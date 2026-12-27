import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import TerminalView from '../components/TerminalView';
import VncView from '../components/VncView';
import { userApi, getErrorMessage, externalId } from '../services/api';
import '../styles/globals.css';
import { readStoredLanguage } from '../components/LanguageSwitch';
import { translatePortalText } from '../i18n';
import PageSkeleton from '../components/PageSkeleton';
import ServiceLogo, { serviceOsFamily } from '../components/ServiceLogo';
import ConsoleCaptureControls from '../components/ConsoleCaptureControls';
import NetworkSetupPanel from '../components/NetworkSetupPanel';
import VmUploadControl from '../components/VmUploadControl';
import RdpView from '../components/RdpView';
import usePageTitle from '../hooks/usePageTitle';
import { useConsolePrefs } from '../services/consoleSession';
import { ArrowLeftIcon, ChevronDownIcon, CloseIcon, GlobeIcon } from '../components/Icons';
import { openPortalTab } from '../services/portalContext';

// 1.5.119: popups that belong to the console bar (they are portals outside the header).
const BAR_POPUPS = '.console-pop, .rdp-paste-menu, .action-menu-floating, .vm-upload-panel, .console-netsetup-drawer';

function SessionTimer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const pad = (value) => String(value).padStart(2, '0');
  return <span>Session {pad(Math.floor(seconds / 3600))}:{pad(Math.floor((seconds % 3600) / 60))}:{pad(seconds % 60)}</span>;
}

// 1.4.20: info = { paused, base (recorded ms), at (timestamp of base) }.
function RecElapsed({ info }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const ms = info.paused ? info.base : info.base + (now - info.at);
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (value) => String(value).padStart(2, '0');
  return <span className="mono">{Math.floor(total / 3600) ? `${Math.floor(total / 3600)}:` : ''}{pad(Math.floor((total % 3600) / 60))}:{pad(total % 60)}</span>;
}

// 1.5.61: chip in the console bar that copies its text, with a short note (no X)
function CopyChip({ value, mono = false, language }) {
  const [state, setState] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(String(value || '')); } catch (_) { ok = false; }
    setState(ok ? 'ok' : 'fail');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(''), 1600);
  };
  const de = language === 'de';
  const label = state === 'ok' ? (de ? 'Kopiert' : 'Copied') : state === 'fail' ? (de ? 'Kopieren nicht möglich' : 'Copy failed') : value;
  return <button type="button" className={`console-v2-chip ${mono ? 'mono' : ''} ${state ? 'is-' + state : ''}`} onClick={copy} title={de ? 'Klicken zum Kopieren' : 'Click to copy'} aria-label={(de ? 'Kopieren: ' : 'Copy: ') + value}>
    <span aria-live="polite">{label}</span>
  </button>;
}

// 1.5.158: the console page works with the fields of a cluster server; a server without a cluster
// is shown as a running machine with an SSH console (it can be neither started nor stopped here).
function externalConsoleResource(server, resourceId) {
  if (!server) return null;
  const de = readStoredLanguage() === 'de';
  return {
    id: resourceId,
    external: true,
    name: server.name,
    status: 'running',
    type: 'external',
    consoleMode: 'ssh',
    manualIp: server.host,
    sshPort: server.sshPort,
    clusterName: de ? 'Kein Cluster' : 'No cluster',
    node: server.info?.hostname || '',
    operatingSystem: server.info?.os || '',
    capabilities: { canConsole: !!server.login?.username, canPower: false }
  };
}

export default function ConsolePage() {
  const { resourceId } = useParams();
  const [resource, setResource] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [powerError, setPowerError] = useState('');
  const [machineTransition, setMachineTransition] = useState('');
  const [transitionSawOffline, setTransitionSawOffline] = useState(false);
  const [transitionPhase, setTransitionPhase] = useState('power');
  const [consoleGeneration, setConsoleGeneration] = useState(0);
  const closeCheckTimer = useRef(null);
  const closeConsoleSessionRef = useRef(null);
  const closingTabRef = useRef(false);
  const [consoleToolbarTarget, setConsoleToolbarTarget] = useState(null);
  // 1.3.168: the top bar can be hidden; a small arrow brings it back floating
  // over the terminal / VM screen. The choice is remembered per browser.
  // 1.4.10: terminal and graphical consoles start with the bar hidden; a bar
  // the user pins explicitly stays pinned (remembered in this browser).
  const [barHidden, setBarHidden] = useState(() => {
    try { return window.localStorage.getItem('portal-console-bar-pinned') !== '1'; } catch (_) { return true; }
  });
  // 1.4.198: console settings of this machine from the account (scaling, quality, keyboard
  // layout, pinned bar, preferred connection). They follow the user to every browser.
  const [prefs, updatePrefs, prefsReady] = useConsolePrefs(resourceId);
  useEffect(() => {
    if (typeof prefs.barPinned === 'boolean') setBarHidden(!prefs.barPinned);
  }, [prefs.barPinned]);
  // Embedded in a desktop window (?embed=1): no back link, "close" closes that window.
  const embedded = (() => { try { return new URLSearchParams(window.location.search).get('embed') === '1' && window.parent !== window; } catch (_) { return false; } })();
  const [barPeek, setBarPeek] = useState(false);
  const topbarRef = useRef(null);
  const peekTimer = useRef(null);
  const setHidden = useCallback((value) => {
    setBarHidden(value);
    setBarPeek(false);
    try {
      if (value) window.localStorage.removeItem('portal-console-bar-pinned');
      else window.localStorage.setItem('portal-console-bar-pinned', '1');
    } catch (_) { /* storage unavailable */ }
    updatePrefs({ barPinned: !value });
  }, [updatePrefs]);
  // The pre-1.4.9 key could keep the bar open unintentionally – drop it.
  useEffect(() => { try { window.localStorage.removeItem('portal-console-bar-hidden'); } catch (_) { /* storage unavailable */ } }, []);
  // Opened by a click/tap the bar stays until a click outside; opened by
  // hovering the arrow it stays while the pointer is on it and closes 1.5 s
  // after leaving (or 3 s after the arrow when the bar was never entered).
  const peekPinnedRef = useRef(false);
  const clearPeekTimer = useCallback(() => {
    if (peekTimer.current) { clearTimeout(peekTimer.current); peekTimer.current = null; }
  }, []);
  const hidePeekAfter = useCallback((ms) => {
    clearPeekTimer();
    if (peekPinnedRef.current) return;
    // 1.5.119: an open popup of the bar (paste menu, keys, clipboard, view, "…" menu) counts as part of the bar,
    // so the bar never folds away underneath it; check again once it is closed.
    const tick = () => {
      if (document.querySelector(BAR_POPUPS)) { peekTimer.current = setTimeout(tick, 500); return; }
      peekTimer.current = null;
      setBarPeek(false);
    };
    peekTimer.current = setTimeout(tick, ms);
  }, [clearPeekTimer]);
  const showPeek = useCallback(() => {
    clearPeekTimer();
    setBarPeek(true);
    hidePeekAfter(3000);
  }, [clearPeekTimer, hidePeekAfter]);
  const openPeekPinned = useCallback(() => {
    peekPinnedRef.current = true;
    clearPeekTimer();
    setBarPeek(true);
  }, [clearPeekTimer]);
  const hidePeekSoon = useCallback(() => hidePeekAfter(1500), [hidePeekAfter]);
  useEffect(() => { if (!barPeek) peekPinnedRef.current = false; }, [barPeek]);
  useEffect(() => {
    if (!barHidden || !barPeek) return undefined;
    // Touch: tapping outside the floating bar hides it again.
    const onPointer = (event) => {
      if (topbarRef.current && !topbarRef.current.contains(event.target) && !event.target.closest?.(`.console-v2-reveal, ${BAR_POPUPS}`)) setBarPeek(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [barHidden, barPeek]);
  // 1.5.119: the pointer on a popup of the bar counts as "on the bar": the header's mouseleave
  // fires when moving into a popup, so track the pointer on the document and keep the bar open there.
  useEffect(() => {
    if (!barHidden || !barPeek) return undefined;
    let inside = false;
    const onMove = (event) => {
      const target = event.target;
      const now = Boolean((topbarRef.current && topbarRef.current.contains(target)) || target?.closest?.(BAR_POPUPS));
      if (now) clearPeekTimer();
      else if (inside) hidePeekSoon();
      inside = now;
    };
    document.addEventListener('pointermove', onMove, true);
    return () => document.removeEventListener('pointermove', onMove, true);
  }, [barHidden, barPeek, clearPeekTimer, hidePeekSoon]);
  useEffect(() => () => { if (peekTimer.current) clearTimeout(peekTimer.current); }, []);

  useEffect(() => {
    document.documentElement.classList.add('console-route-active');
    document.body.classList.add('console-route-active');
    return () => {
      document.documentElement.classList.remove('console-route-active');
      document.body.classList.remove('console-route-active');
      if (closeCheckTimer.current) clearTimeout(closeCheckTimer.current);
    };
  }, []);

  const fetchResource = useCallback(async ({ initial = false } = {}) => {
    try {
      if (initial) setLoading(true);
      if (initial) setError('');
      // 1.5.158: a server without a cluster ("ext-<id>") only has the SSH console
      const ext = externalId(resourceId);
      const res = ext ? await userApi.getExternalServer(ext) : await userApi.getResourceDetails(resourceId);
      const next = ext ? externalConsoleResource(res.data.server, resourceId) : (res.data.resource || null);
      setResource(next);
      return next;
    } catch (err) {
      if (initial) setError(getErrorMessage(err, 'Server konnte nicht geladen werden.'));
      return null;
    } finally {
      if (initial) setLoading(false);
    }
  }, [resourceId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await fetchResource({ initial: true });
    })();
    return () => { cancelled = true; };
  }, [fetchResource]);

  const beginTransition = useCallback((kind, { sawOffline = false } = {}) => {
    setTransitionSawOffline(!!sawOffline);
    setTransitionPhase('power');
    setPowerError('');
    setMachineTransition(kind);
  }, []);

  useEffect(() => {
    if (!machineTransition) return undefined;
    let cancelled = false;
    let polling = false;

    const poll = async () => {
      if (polling || cancelled) return;
      polling = true;
      try {
        const [next, readinessResponse] = await Promise.all([
          fetchResource(),
          userApi.getConsoleReadiness(resourceId).catch(() => null)
        ]);
        if (cancelled || !next) return;

        const readiness = readinessResponse?.data || {};
        const running = next.status === 'running';
        const ready = !!readiness.ready;
        setTransitionPhase(readiness.phase || (running ? 'console' : 'power'));

        if (!running || readiness.powerReady === false || !ready) {
          if (machineTransition === 'rebooting') setTransitionSawOffline(true);
          return;
        }

        if (machineTransition === 'starting') {
          setMachineTransition('');
          setTransitionPhase('ready');
          setConsoleGeneration(value => value + 1);
          return;
        }

        if (machineTransition === 'rebooting' && transitionSawOffline) {
          setMachineTransition('');
          setTransitionPhase('ready');
          setConsoleGeneration(value => value + 1);
        }
      } finally {
        polling = false;
      }
    };

    poll();
    const timer = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [machineTransition, transitionSawOffline, fetchResource, resourceId]);

  // 1.4.2: the active console view registers its picture source here, so a
  // running recording survives reconnects (the source simply changes).
  const captureSourceRef = useRef(null);
  const [captureAvailable, setCaptureAvailable] = useState(false);
  const [recordingInfo, setRecordingInfo] = useState(null);
  const registerCaptureSource = useCallback((source) => {
    captureSourceRef.current = source || null;
    setCaptureAvailable(!!source);
  }, []);
  const getCaptureSource = useCallback(() => captureSourceRef.current, []);
  // 1.4.6: network values panel; VNC consoles can type them into the VM.
  const [netOpen, setNetOpen] = useState(false);
  const typerRef = useRef(null);
  const [canType, setCanType] = useState(false);
  const registerTyper = useCallback((typer) => { typerRef.current = typer || null; setCanType(!!typer); }, []);
  const typeIntoVm = useCallback((text) => { typerRef.current?.(text); }, []);
  // 1.4.17: offer VirtIO-GPU (hardware cursor) when a VM still uses std VGA.
  const [display, setDisplay] = useState(null);
  const [displayBusy, setDisplayBusy] = useState(false);
  const [displayDismissed, setDisplayDismissed] = useState(() => {
    try { return window.sessionStorage.getItem(`portal-display-hint-${resourceId}`) === '1'; } catch (_) { return false; }
  });

  const registerConsoleSessionCloser = useCallback((closer) => {
    closeConsoleSessionRef.current = typeof closer === 'function' ? closer : null;
  }, []);

  useEffect(() => {
    const closeSession = () => {
      try { closeConsoleSessionRef.current?.(); } catch (_) { /* noop */ }
    };
    window.addEventListener('pagehide', closeSession);
    return () => window.removeEventListener('pagehide', closeSession);
  }, []);

  const closeTab = useCallback(() => {
    closingTabRef.current = true;
    try { closeConsoleSessionRef.current?.(); } catch (_) { /* noop */ }
    // 1.4.198: inside a desktop window the desktop closes that window.
    if (embedded) {
      try { window.parent.postMessage({ type: 'portal-console-close', resourceId: String(resourceId) }, window.location.origin); } catch (_) { /* noop */ }
      return;
    }

    // Give the WebSocket close handshake a brief head start so the backend can
    // end the Proxmox/SSH upstream cleanly before the browser tab disappears.
    window.setTimeout(() => {
      window.close();
      // Browsers refuse window.close() for tabs that were not script-opened.
      // In that case, leave the closed console page and return to the portal.
      window.setTimeout(() => {
        if (!window.closed) window.location.assign('/dashboard');
      }, 160);
    }, 50);
  }, [embedded, resourceId]);

  const startMachine = async () => {
    if (!resource?.capabilities?.canPower) return;
    try {
      beginTransition('starting');
      await userApi.powerAction(resource.id, 'start');
    } catch (err) {
      setMachineTransition('');
      setPowerError(getErrorMessage(err, 'Maschine konnte nicht gestartet werden.'));
      await fetchResource();
    }
  };

  // 1.3.171: "?start=1" (from the VM creation dialog) starts a stopped VM right
  // away, so the console is already connected when the boot menu appears.
  const autoStartRef = useRef(false);
  useEffect(() => {
    if (autoStartRef.current || !resource) return;
    let wanted = false;
    try { wanted = new URLSearchParams(window.location.search).get('start') === '1'; } catch (_) { wanted = false; }
    if (!wanted) return;
    autoStartRef.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('start');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    } catch (_) { /* keep the URL */ }
    if (resource.status !== 'running' && resource.capabilities?.canPower) {
      // 1.4.0: Windows ISOs need a key press to boot from CD – the backend sends it.
      startMachine().then(() => userApi.sendBootKeys(resource.id).catch(() => {}));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource]);

  const handleRebootDetected = useCallback(() => {
    // The console connection has already closed after the reboot command, so
    // this is our offline edge. Reconnect only after the readiness probe later
    // confirms that the real console target is usable again.
    beginTransition('rebooting', { sawOffline: true });
  }, [beginTransition]);

  const handleConsoleClosed = useCallback(({ rebootRequested } = {}) => {
    if (closingTabRef.current || rebootRequested || machineTransition) return;
    let attempts = 0;
    const inspect = async () => {
      attempts += 1;
      const next = await fetchResource();
      if (next && next.status !== 'running') {
        beginTransition('rebooting', { sawOffline: true });
        return;
      }
      if (attempts < 5) closeCheckTimer.current = setTimeout(inspect, 1500);
    };
    closeCheckTimer.current = setTimeout(inspect, 700);
  }, [beginTransition, fetchResource, machineTransition]);

  const caps = resource?.capabilities || {};
  const canUseConsole = !!caps.canConsole;
  const isRunning = resource?.status === 'running';
  const language = readStoredLanguage();
  const text = (value) => translatePortalText(value, language);
  const isSshConsole = resource?.consoleMode === 'ssh';
  // 1.3.166: VMs get the graphical console.
  const isVncConsole = !isSshConsole && String(resource?.type || '').toLowerCase() === 'qemu';
  const consoleTarget = isSshConsole
    ? `${resource?.manualIp || resource?.primaryIp || text('Unbekannte IP')}:${resource?.sshPort || 22}`
    : (resource?.node || text('Unbekannter Node'));

  const waitingForMachine = machineTransition === 'starting' || machineTransition === 'rebooting';
  // 1.4.34: RDP when the VM answers on port 3389, otherwise the VNC console.
  // Checked again after every (re)start; the user can switch either way.
  const [rdpState, setRdpState] = useState('unknown'); // unknown | checking | available | unavailable
  const [preferVnc, setPreferVncState] = useState(() => prefs.connection === 'vnc');
  // The last connection the user picked for this machine is remembered in the account.
  const setPreferVnc = useCallback((value, { remember = true } = {}) => {
    setPreferVncState(value);
    if (remember) updatePrefs({ connection: value ? 'vnc' : 'rdp' });
  }, [updatePrefs]);
  useEffect(() => { if (prefs.connection === 'vnc') setPreferVncState(true); if (prefs.connection === 'rdp') setPreferVncState(false); }, [prefs.connection]);
  const [rdpReason, setRdpReason] = useState('');
  const [rdpLateNotice, setRdpLateNotice] = useState(false);
  // 1.4.52: admin-assigned VMs (with a service IP) can use RDP as well.
  // 1.4.111: RDP only for Windows VMs; Linux VMs always use the graphical console (VNC).
  const isWindowsVm = serviceOsFamily(resource) === 'windows';
  const rdpCandidate = isVncConsole && isWindowsVm && (!!resource?.isSelfService || !!resource?.manualIp) && isRunning && !waitingForMachine;
  useEffect(() => {
    if (!rdpCandidate || !resource?.id) { setRdpState('unknown'); setRdpReason(''); return undefined; }
    let active = true;
    let timer = null;
    setRdpState('checking');
    setRdpLateNotice(false);
    // 1.4.37: keep checking while the VNC console is shown. When RDP becomes
    // available later (e.g. just enabled in Windows) the running VNC session
    // stays, the switch button appears and a short notice says so.
    const poll = () => {
      timer = window.setTimeout(() => {
        userApi.getRdpStatus(resource.id)
          .then((response) => {
            if (!active) return;
            if (response.data?.available) { setPreferVnc(true, { remember: false }); setRdpState('available'); setRdpReason(''); setRdpLateNotice(true); return; }
            setRdpReason(response.data?.reason || '');
            poll();
          })
          .catch(() => { if (active) poll(); });
      }, 20000);
    };
    // 1.4.40: never block the console longer than a few seconds. A slow
    // answer shows VNC first; if RDP turns out to be available shortly after,
    // the console still switches to it.
    const slowTimer = window.setTimeout(() => { if (active) setRdpState((current) => (current === 'checking' ? 'unavailable' : current)); }, 5000);
    userApi.getRdpStatus(resource.id)
      .then((response) => {
        if (!active) return;
        window.clearTimeout(slowTimer);
        const available = !!response.data?.available;
        setRdpState(available ? 'available' : 'unavailable');
        setRdpReason(available ? '' : (response.data?.reason || ''));
        if (!available) poll();
      })
      .catch(() => { if (active) { window.clearTimeout(slowTimer); setRdpState('unavailable'); poll(); } });
    return () => { active = false; window.clearTimeout(timer); window.clearTimeout(slowTimer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rdpCandidate, resource?.id, consoleGeneration]);
  useEffect(() => {
    if (!rdpLateNotice) return undefined;
    const timer = window.setTimeout(() => setRdpLateNotice(false), 8000);
    return () => window.clearTimeout(timer);
  }, [rdpLateNotice]);
  const useRdp = rdpState === 'available' && !preferVnc;
  // 1.4.55: the tab shows which machine and which connection is open.
  usePageTitle(
    resource?.name || null,
    !resource ? null : isSshConsole ? 'SSH' : isVncConsole ? (useRdp ? 'RDP' : (language === 'de' ? 'Konsole' : 'Console')) : 'Terminal'
  );
  const canSwitchDisplay = isVncConsole && !!resource?.isSelfService && !!caps.canPower;
  useEffect(() => {
    if (!canSwitchDisplay || !resource?.id) { setDisplay(null); return undefined; }
    let active = true;
    userApi.getVmDisplay(resource.id).then((response) => { if (active) setDisplay(response.data || null); }).catch(() => { if (active) setDisplay(null); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSwitchDisplay, resource?.id, consoleGeneration]);
  const enableVirtioDisplay = async () => {
    setDisplayBusy(true);
    try { setDisplay((await userApi.setVmDisplay(resource.id, 'virtio')).data || null); }
    catch (err) { setPowerError(getErrorMessage(err, language === 'de' ? 'Grafik konnte nicht umgestellt werden.' : 'The display could not be changed.')); }
    finally { setDisplayBusy(false); }
  };
  // 1.4.30: Windows often ignores the normal (ACPI) reboot, e.g. during setup.
  // After asking for a reboot the portal checks for up to 90 s whether the new
  // display is active; otherwise it offers a hard restart (stop + start).
  const [displayPhase, setDisplayPhase] = useState('idle'); // idle | waiting | stuck | hard
  const displayPollRef = useRef(null);
  useEffect(() => () => { if (displayPollRef.current) clearInterval(displayPollRef.current); }, []);
  const watchDisplayApplied = () => {
    if (displayPollRef.current) clearInterval(displayPollRef.current);
    const startedAt = Date.now();
    displayPollRef.current = setInterval(async () => {
      try {
        const next = (await userApi.getVmDisplay(resource.id)).data || null;
        if (next && next.current === 'virtio') {
          clearInterval(displayPollRef.current);
          displayPollRef.current = null;
          setDisplay(next);
          setDisplayPhase('idle');
          setConsoleGeneration((value) => value + 1);
          return;
        }
      } catch (_) { /* VM restarting */ }
      if (Date.now() - startedAt > 90000) {
        clearInterval(displayPollRef.current);
        displayPollRef.current = null;
        setDisplayPhase('stuck');
      }
    }, 5000);
  };
  const rebootForDisplay = async () => {
    setDisplayBusy(true);
    try {
      await userApi.powerAction(resource.id, 'reboot');
      setDisplayPhase('waiting');
      watchDisplayApplied();
    } catch (err) {
      setPowerError(getErrorMessage(err, language === 'de' ? 'Neustart fehlgeschlagen.' : 'Reboot failed.'));
    } finally { setDisplayBusy(false); }
  };
  const hardRestartForDisplay = async () => {
    setDisplayBusy(true);
    setDisplayPhase('hard');
    try {
      const next = (await userApi.hardRestartForDisplay(resource.id)).data || null;
      if (next) setDisplay(next);
      setDisplayPhase('idle');
      setConsoleGeneration((value) => value + 1);
    } catch (err) {
      setDisplayPhase('stuck');
      setPowerError(getErrorMessage(err, language === 'de' ? 'Harter Neustart fehlgeschlagen.' : 'Hard restart failed.'));
    } finally { setDisplayBusy(false); }
  };
  const dismissDisplayHint = () => {
    setDisplayDismissed(true);
    try { window.sessionStorage.setItem(`portal-display-hint-${resourceId}`, '1'); } catch (_) { /* storage unavailable */ }
  };
  const displayPendingVirtio = display && display.pending === 'virtio' && display.current !== 'virtio';
  const showDisplayHint = !!display && !displayDismissed && display.current !== 'virtio' && !waitingForMachine && !useRdp;

  const backTarget = resource?.appStoreApp ? '/dashboard?tab=apps' : `/dashboard?tab=services${resource?.id ? `&service=${resource.id}` : ''}`;
  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else document.documentElement.requestFullscreen?.();
    } catch (_) { /* not supported */ }
  };

  // 1.3.131: professional layout – slim top bar, terminal as a window.
  return (
    <div className={`app-page console-page console-v2 ${barHidden ? 'bar-hidden' : ''} ${barHidden && barPeek ? 'bar-peek' : ''} ${embedded ? 'is-embedded' : ''}`}>
      {barHidden ? (
        <button
          type="button"
          className="console-v2-reveal"
          onMouseEnter={showPeek}
          onClick={openPeekPinned}
          title={language === 'de' ? 'Leiste anzeigen' : 'Show bar'}
          aria-label={language === 'de' ? 'Leiste anzeigen' : 'Show bar'}
          aria-expanded={barPeek}
        >
          <ChevronDownIcon size={16} />
        </button>
      ) : null}
      {recordingInfo && barHidden && !barPeek ? (
        <button type="button" className={`console-rec-indicator ${recordingInfo.paused ? 'is-paused' : ''}`} onClick={openPeekPinned} title={language === 'de' ? 'Aufnahme läuft, Leiste anzeigen' : 'Recording, show bar'}>
          <i aria-hidden="true" />{recordingInfo.paused ? (language === 'de' ? 'PAUSE' : 'PAUSED') : 'REC'} <RecElapsed info={recordingInfo} />
        </button>
      ) : null}
      <header
        className="console-v2-topbar"
        ref={topbarRef}
        onMouseEnter={barHidden ? clearPeekTimer : undefined}
        onMouseLeave={barHidden ? hidePeekSoon : undefined}
        onFocus={barHidden ? clearPeekTimer : undefined}
        onPointerDown={barHidden ? () => { peekPinnedRef.current = true; clearPeekTimer(); } : undefined}
      >
        {embedded ? null : (
          <Link className="console-v2-back" to={backTarget} title={text('Zurück')} aria-label={text('Zurück')}>
            <ArrowLeftIcon size={16} />
          </Link>
        )}
        {resource ? <ServiceLogo resource={resource} size={16} box={28} className="console-v2-logo" /> : null}
        <div className="console-v2-crumb">
          <span className="console-v2-crumb-parent">{resource?.appStoreApp ? 'Apps' : 'Server'}</span>
          <span className="console-v2-crumb-sep" aria-hidden="true">›</span>
          <strong title={resource?.name || ''}>{resource?.name || text('Konsole')}</strong>
        </div>
        <div className="console-v2-status" ref={setConsoleToolbarTarget} />
        {resource ? (
          <div className="console-v2-meta" aria-label={text('Konsoleninformationen')}>
            {/* 1.5.61: both chips copy their text on click */}
            <CopyChip value={[resource.clusterName, resource.node].filter(Boolean).join(' · ') || text('Unbekannter Cluster')} language={language} />
            {/* 1.4.22: VMID and console type removed – not relevant for users. */}
            {isSshConsole ? <CopyChip mono value={consoleTarget} language={language} /> : (resource.primaryIp ? <CopyChip mono value={resource.primaryIp} language={language} /> : null)}
          </div>
        ) : null}
        <div className="console-v2-spacer" />
        <div className="console-v2-actions">
          {/* 1.4.57: upload also for admin-assigned VMs (runs via the guest agent). */}
          {resource && canUseConsole && String(resource.type || '').toLowerCase() === 'qemu' ? (
            <VmUploadControl resourceId={resource.id} available={isRunning && !waitingForMachine} onAttention={barHidden ? openPeekPinned : undefined} />
          ) : null}
          {resource && canUseConsole && resource.isSelfService && String(resource.type || '').toLowerCase() === 'qemu' ? (
            <button type="button" className={`console-v2-icon ${netOpen ? 'is-active' : ''}`} onClick={() => setNetOpen((value) => !value)} title={language === 'de' ? 'Netzwerkwerte' : 'Network values'} aria-label={language === 'de' ? 'Netzwerkwerte' : 'Network values'} aria-expanded={netOpen}>
              <GlobeIcon size={16} />
            </button>
          ) : null}
          {resource && canUseConsole && !resource.external ? (
            <ConsoleCaptureControls
              resourceId={resource.id}
              resourceName={resource.name}
              getSource={getCaptureSource}
              available={captureAvailable && isRunning && !waitingForMachine}
              onRecordingChange={setRecordingInfo}
              onAttention={barHidden ? openPeekPinned : undefined}
            />
          ) : null}
          <button
            type="button"
            className={`console-v2-icon console-v2-bar-toggle ${barHidden ? 'is-hidden' : ''}`}
            onClick={() => setHidden(!barHidden)}
            title={barHidden ? (language === 'de' ? 'Leiste fest anzeigen' : 'Pin bar') : (language === 'de' ? 'Leiste ausblenden' : 'Hide bar')}
            aria-label={barHidden ? (language === 'de' ? 'Leiste fest anzeigen' : 'Pin bar') : (language === 'de' ? 'Leiste ausblenden' : 'Hide bar')}
          >
            <ChevronDownIcon size={16} />
          </button>
          <button type="button" className="console-v2-icon" onClick={toggleFullscreen} title={(language === 'de' ? 'Vollbild' : 'Fullscreen')} aria-label={(language === 'de' ? 'Vollbild' : 'Fullscreen')}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          </button>
          {embedded ? (
            <button type="button" className="console-v2-icon" onClick={() => openPortalTab(`/console/${resourceId}`)} title={language === 'de' ? 'In neuem Tab öffnen' : 'Open in a new tab'} aria-label={language === 'de' ? 'In neuem Tab öffnen' : 'Open in a new tab'}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" /></svg>
            </button>
          ) : null}
          <button type="button" className="console-v2-icon" onClick={closeTab} title={embedded ? (language === 'de' ? 'Konsole schließen' : 'Close console') : text('Tab schließen')} aria-label={embedded ? (language === 'de' ? 'Konsole schließen' : 'Close console') : text('Tab schließen')}>
            <CloseIcon size={16} />
          </button>
        </div>
      </header>

      {netOpen && resource ? (
        <aside className="console-netsetup-drawer" aria-label={language === 'de' ? 'Netzwerkwerte' : 'Network values'}>
          <div className="console-netsetup-head">
            <strong>{language === 'de' ? 'Netzwerk für die Installation' : 'Network for the installation'}</strong>
            <button type="button" className="console-v2-icon" onClick={() => setNetOpen(false)} aria-label={language === 'de' ? 'Schließen' : 'Close'}><CloseIcon size={16} /></button>
          </div>
          <NetworkSetupPanel resourceId={resource.id} onType={isVncConsole && canType ? typeIntoVm : null} compact />
        </aside>
      ) : null}
      <main className="console-page-main console-v2-main">
        {loading && <PageSkeleton variant="console" compact />}
        {error && <div className="alert alert-danger">{error}</div>}

        {!loading && !error && resource && !canUseConsole && (
          <section className="panel-card console-page-message">
            <h2>{text('Keine Konsolenberechtigung')}</h2>
            <p>{text('Der API-Token dieses Clusters erlaubt keinen Konsolen-Zugriff.')}</p>
          </section>
        )}

        {!loading && !error && resource && canUseConsole && waitingForMachine && (
          <section className="panel-card console-page-message console-machine-wait">
            {/* 1.4.29: spinner above a centred title, no trailing dots. */}
            <span className="spinner" aria-hidden="true"></span>
            <h2>{machineTransition === 'rebooting'
              ? (language === 'de' ? 'Maschine wird neu gestartet' : 'Machine is restarting')
              : (language === 'de' ? 'Maschine wird gestartet' : 'Machine is starting')}</h2>
            <p>{isSshConsole
              ? (transitionPhase === 'ssh'
                ? (language === 'de' ? 'SSH-Anmeldung wird getestet' : 'Testing SSH login')
                : transitionPhase === 'credentials'
                  ? (language === 'de' ? 'SSH-Zugang wird geprüft' : 'Checking SSH access')
                  : (language === 'de' ? 'Warte auf das System' : 'Waiting for the system'))
              : (language === 'de' ? 'Konsole wird vorbereitet' : 'Preparing the console')}
            </p>
          </section>
        )}

        {!loading && !error && resource && canUseConsole && !isRunning && !waitingForMachine && (
          <section className="panel-card console-page-message">
            <h2>{text('Maschine ist gestoppt')}</h2>
            <p>{text('Starte die Maschine zuerst, danach kann die Konsole geöffnet werden.')}</p>
            {powerError && <div className="alert alert-danger">{powerError}</div>}
            {caps.canPower && (
              <div className="form-actions console-start-actions">
                <button type="button" className="btn-primary" onClick={startMachine}>{text('Maschine starten')}</button>
              </div>
            )}
          </section>
        )}

        {!loading && !error && resource && canUseConsole && isRunning && !waitingForMachine && (
          <section className="console-v2-window">
            <div className="console-v2-window-head">
              <span className="console-v2-tab"><i aria-hidden="true" />{resource.name}</span>
              <span className="console-v2-window-hint">{isVncConsole
                ? (language === 'de' ? 'In das Bild klicken für Tastatur und Maus. Tastenkombinationen, Zwischenablage und Ansicht findest du in der Leiste.' : 'Click into the screen for keyboard and mouse. Key combinations, clipboard and view are in the bar.')
                : (language === 'de' ? 'Strg/Cmd + C / V zum Kopieren und Einfügen · Rechtsklick fügt ein' : 'Ctrl/Cmd + C / V to copy and paste · right-click pastes')}</span>
            </div>
            {showDisplayHint ? (
              <div className="console-display-hint" role="status">
                <span>
                  {displayPhase === 'waiting'
                    ? (language === 'de' ? 'Neustart angefordert. Warte, bis die VM neu gestartet ist.' : 'Reboot requested. Waiting for the VM to restart.')
                    : displayPhase === 'hard'
                      ? (language === 'de' ? 'VM wird hart neu gestartet.' : 'Hard restarting the VM.')
                      : displayPhase === 'stuck'
                        ? (language === 'de' ? 'Die VM hat den Neustart ignoriert (Windows tut das z. B. während der Einrichtung). Ein harter Neustart wirkt sofort, ungespeicherte Daten in der VM gehen dabei verloren.' : 'The VM ignored the reboot (Windows does this e.g. during setup). A hard restart works immediately, unsaved data inside the VM is lost.')
                        : displayPendingVirtio
                          ? (language === 'de' ? 'Schnellere Grafik ist eingestellt. Sie wirkt nach einem Neustart der VM.' : 'Faster graphics are set. They take effect after a VM reboot.')
                          : (language === 'de' ? 'Maus verzögert? Mit VirtIO-GPU zeichnet der Browser den Mauszeiger selbst, das ist deutlich flüssiger.' : 'Laggy mouse? With VirtIO-GPU the browser draws the pointer itself, which is much smoother.')}
                  {display.windows && displayPhase === 'idle' ? (language === 'de' ? ' Windows braucht dafür den VirtIO-Grafiktreiber (virtio-win-guest-tools).' : ' Windows needs the VirtIO graphics driver (virtio-win-guest-tools).') : ''}
                </span>
                <span className="console-display-hint-actions">
                  {displayPhase === 'waiting' || displayPhase === 'hard' ? <span className="spinner console-display-hint-spinner" aria-hidden="true" /> : null}
                  {displayPhase === 'stuck'
                    ? <button type="button" className="btn-primary btn-small" onClick={hardRestartForDisplay} disabled={displayBusy}>{language === 'de' ? 'Hart neu starten' : 'Hard restart'}</button>
                    : displayPhase === 'idle' && displayPendingVirtio
                      ? <button type="button" className="btn-primary btn-small" onClick={rebootForDisplay} disabled={displayBusy}>{language === 'de' ? 'Jetzt neu starten' : 'Reboot now'}</button>
                      : displayPhase === 'idle'
                        ? <button type="button" className="btn-primary btn-small" onClick={enableVirtioDisplay} disabled={displayBusy}>{language === 'de' ? 'VirtIO-GPU aktivieren' : 'Enable VirtIO-GPU'}</button>
                        : null}
                  <button type="button" className="console-v2-icon" onClick={dismissDisplayHint} aria-label={language === 'de' ? 'Ausblenden' : 'Dismiss'}><CloseIcon size={14} /></button>
                </span>
              </div>
            ) : null}
            {rdpLateNotice && !useRdp ? (
              <div className="console-display-hint" role="status">
                <span>{language === 'de' ? 'Remote Desktop ist jetzt verfügbar und deutlich flüssiger.' : 'Remote desktop is now available and much smoother.'}</span>
                <span className="console-display-hint-actions">
                  <button type="button" className="btn-primary btn-small" onClick={() => { setPreferVnc(false); setRdpLateNotice(false); }}>{language === 'de' ? 'Zu Remote Desktop wechseln' : 'Switch to remote desktop'}</button>
                </span>
              </div>
            ) : null}
            <div className="console-v2-window-body">
            {isVncConsole && (rdpState === 'checking' || !prefsReady) ? (
              <div className="console-mode-checking"><span className="spinner" aria-hidden="true" /></div>
            ) : isVncConsole && useRdp ? (
              <RdpView
                key={`rdp-${resource.id}-${consoleGeneration}`}
                resourceId={resource.id}
                toolbarTarget={consoleToolbarTarget}
                prefs={prefs}
                onPrefsChange={updatePrefs}
                onConnectionClosed={handleConsoleClosed}
                onSessionCloserReady={registerConsoleSessionCloser}
                onCaptureSourceReady={registerCaptureSource}
                onUseVnc={() => setPreferVnc(true)}
                onTyperReady={registerTyper}
              />
            ) : isVncConsole ? (
              <VncView
                key={`vnc-${resource.id}-${consoleGeneration}`}
                resourceId={resource.id}
                toolbarTarget={consoleToolbarTarget}
                prefs={prefs}
                onPrefsChange={updatePrefs}
                onConnectionClosed={handleConsoleClosed}
                onSessionCloserReady={registerConsoleSessionCloser}
                onCaptureSourceReady={registerCaptureSource}
                onTyperReady={registerTyper}
                onUseRdp={rdpState === 'available' ? () => setPreferVnc(false) : rdpReason === 'unknown' ? () => { setPreferVnc(false); setRdpState('available'); } : undefined}
              />
            ) : (
            <TerminalView
              key={`${resource.id}-${consoleGeneration}`}
              resourceId={resource.id}
              resourceName={resource.name}
              fullscreen
              toolbarTarget={consoleToolbarTarget}
              onRebootDetected={handleRebootDetected}
              onConnectionClosed={handleConsoleClosed}
              onSessionCloserReady={registerConsoleSessionCloser}
              onCaptureSourceReady={registerCaptureSource}
            />
            )}
            </div>
            <div className="console-v2-window-foot">
              <span>{isSshConsole ? 'SSH' : isVncConsole ? (useRdp ? 'RDP' : 'VNC') : 'Proxmox xterm.js'}</span>
              {isVncConsole && !useRdp && rdpState === 'unavailable' && rdpReason ? (
                <span className="console-v2-foot-note">{({
                  'no-rdp': language === 'de' ? 'RDP ist in der VM nicht aktiv (Port 3389 antwortet nicht)' : 'RDP is not active in the VM (port 3389 does not answer)',
                  'no-guacd': language === 'de' ? 'RDP: Remote-Desktop-Dienst des Portals (guacd) nicht erreichbar' : 'RDP: remote desktop service of the portal (guacd) not reachable',
                  'no-ip': language === 'de' ? 'RDP: Die VM hat keine IP-Adresse' : 'RDP: the VM has no IP address',
                  'gateway-cert': language === 'de' ? 'RDP: Zertifikat des Gateways passt nicht' : 'RDP: gateway certificate mismatch',
                  unknown: language === 'de' ? 'RDP nicht prüfbar: Der Guest Agent antwortet nicht' : 'RDP cannot be checked: the guest agent does not answer'
                })[rdpReason] || ''}</span>
              ) : null}
              {isVncConsole ? null : <span>UTF-8</span>}
              <span className="console-v2-spacer" />
              <SessionTimer />
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
