import React, { useEffect, useMemo, useRef, useState } from 'react';
import SegmentBar from './SegmentBar';
import Modal from './Modal';
import IpamAutoToggle, { readIpamAuto } from './ipam/IpamAutoToggle';
import NetworkSetupPanel from './NetworkSetupPanel';
import { AppIcon } from './AppStoreShared';
import { getErrorMessage, translateMessage, userApi } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';
import PortalSelect from './PortalSelect';
import { openPortalTab } from '../services/portalContext';
import CreateLxcCustom, { initialLxcCustom, lxcCustomPayload } from './CreateLxcCustom'; // 1.5.146
import { sortClusters } from '../utils/clusterOrder'; // 1.5.161

export function rangeStyle(value, min, max) {
  const percent = ((Number(value) - Number(min)) / Math.max(Number(max) - Number(min), 1)) * 100;
  return { '--range-progress': `${Math.min(Math.max(percent, 0), 100)}%` };
}
function clamp(value, min, max) { return Math.min(Math.max(Number(value), min), max); }
export function snapWeighted(rawValue, { min, max, minorStep, majorStep }) {
  const raw = clamp(rawValue, min, max);
  const minor = clamp(Math.round(raw / minorStep) * minorStep, min, max);
  const major = Math.round(raw / majorStep) * majorStep;
  return major >= min && major <= max && Math.abs(raw - major) <= minorStep * 0.8 ? major : minor;
}

export const CREATE_TEXT = {
  en: {
    title: 'Create new container', cluster: 'Cluster', select: 'Please select', hostname: 'Hostname', template: 'Template', selectTemplate: 'Select template',
    noTemplates: 'No usable container templates are available for this cluster.', cores: 'CPU cores', ram: 'RAM', disk: 'Disk', password: 'Root password',
    defaultPassword: 'Leave blank to use the cluster default', passwordHint: 'At least 8 characters', cancel: 'Cancel', create: 'Create container', queued: 'Provisioning container', close: 'Close',
    progress: 'Provisioning progress', technical: 'Live log', done: 'Container is ready.', failed: 'Provisioning failed.', unavailable: 'Container self-service is temporarily unavailable.', archive: 'CT archive', prepared: 'Prepared LXC template', typeCt: 'Container', typeVm: 'Virtual machine', vmTitle: 'Create new virtual machine', vmCreate: 'Create VM', vmQueued: 'Creating VM', vmDone: 'The VM is ready. Open the console, the VM then starts and shows the boot menu. Choose the graphical installer there (Debian: “Graphical install”; without input Debian starts a text installer with speech output after 30 seconds).', iso: 'ISO image', selectIso: 'Select ISO image', noIsos: 'No ISO images are approved for this cluster.', needsDisk: (need, max) => `needs ${need} GB disk – limit ${max} GB`, diskFixed: 'Fixed: the image needs exactly the maximum disk size allowed for this cluster.', diskBlockedHint: 'Greyed-out images need more disk than the self-service limit of this cluster. An administrator can raise the limit under Self-Service.', vmHint: 'The VM starts from the ISO. You install the operating system yourself in the graphical web console. Passwords are set in the installer; the network values (static IP) are shown after creation and in the credentials of the VM.', openConsole: 'Open console', vmFailed: 'The VM could not be created.', winHint: 'Windows: at least 4 GB RAM and 64 GB disk. The VM gets UEFI with Secure Boot (and TPM 2.0 for Windows 11 / Server 2022+). You need your own Windows license. Install the operating system in the console, then set the static IP in the network adapter settings.'
  },
  de: {
    title: 'Neuen Container erstellen', cluster: 'Cluster', select: 'Bitte auswählen', hostname: 'Hostname', template: 'Vorlage', selectTemplate: 'Vorlage auswählen',
    noTemplates: 'Für diesen Cluster sind keine verwendbaren Container-Vorlagen verfügbar.', cores: 'CPU-Kerne', ram: 'RAM', disk: 'Festplatte', password: 'Root-Passwort',
    defaultPassword: 'Leer lassen für Cluster-Standard', passwordHint: 'Mindestens 8 Zeichen', cancel: 'Abbrechen', create: 'Container erstellen', queued: 'Container wird bereitgestellt', close: 'Schließen',
    progress: 'Bereitstellungsfortschritt', technical: 'Live-Protokoll', done: 'Container ist bereit.', failed: 'Bereitstellung fehlgeschlagen.', unavailable: 'Der Container-Self-Service ist vorübergehend nicht verfügbar.', archive: 'CT-Archiv', prepared: 'Vorbereitetes LXC-Template', typeCt: 'Container', typeVm: 'Virtuelle Maschine', vmTitle: 'Neue virtuelle Maschine erstellen', vmCreate: 'VM erstellen', vmQueued: 'VM wird erstellt', vmDone: 'Die VM ist bereit. Öffne die Konsole, die VM startet dann und zeigt das Boot-Menü. Wähle dort den grafischen Installer (Debian: „Graphical install“; ohne Eingabe startet Debian nach 30 Sekunden einen Text-Installer mit Sprachausgabe).', iso: 'ISO-Image', selectIso: 'ISO-Image auswählen', noIsos: 'Für diesen Cluster sind keine ISO-Images freigegeben.', needsDisk: (need, max) => `braucht ${need} GB Festplatte – Limit ${max} GB`, diskFixed: 'Fest: Das Image braucht genau die maximale Festplattengröße, die dieser Cluster erlaubt.', diskBlockedHint: 'Ausgegraute Images brauchen mehr Festplatte als das Self-Service-Limit dieses Clusters erlaubt. Ein Administrator kann das Limit unter Self-Service erhöhen.', vmHint: 'Die VM startet vom ISO. Das Betriebssystem installierst du selbst in der grafischen Web-Konsole. Passwörter legst du im Installer fest; die Netzwerkwerte (statische IP) siehst du nach dem Erstellen und in den Zugangsdaten der VM.', openConsole: 'Konsole öffnen', vmFailed: 'Die VM konnte nicht erstellt werden.', winHint: 'Windows: mindestens 4 GB RAM und 64 GB Festplatte. Die VM bekommt UEFI mit Secure Boot (und TPM 2.0 für Windows 11 / Server 2022+). Eine eigene Windows-Lizenz ist nötig. Installiere das System in der Konsole und trage danach die statische IP in den Netzwerkadapter-Einstellungen ein.'
  }
};

// 1.4.109: inside a desktop app the form is shown in the app pane instead of a popup.
function InlineFrame({ title, children, className = '' }) {
  return (
    <section className={`mac-pane ${className}`.trim()}>
      <h1 className="mac-pane-title">{title}</h1>
      {children}
    </section>
  );
}

export default function CreateMachineModal({ options = [], onClose, onCreated, initialJob = null, inline = false, ipamEnabled = true }) {
  const [ipamAuto, setIpamAuto] = useState(readIpamAuto()); // 1.5.67
  const Frame = inline ? InlineFrame : Modal;
  const language = readStoredLanguage();
  const t = CREATE_TEXT[language] || CREATE_TEXT.en;
  const first = sortClusters(options).find(item => item.available !== false); // 1.5.161: first available in alphabetical order
  const [clusterId, setClusterId] = useState(first ? String(first.clusterId) : '');
  const [form, setForm] = useState({ hostname: '', templateProfileId: '', cores: 1, memoryMb: 1024, diskGb: 8, rootPassword: '' });
  const [machineType, setMachineType] = useState('ct');
  const [lxcCustom, setLxcCustom] = useState(null); // 1.5.146: node, CT ID, network, options
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [job, setJob] = useState(initialJob);
  const eventListRef = useRef(null);
  const followEventsRef = useRef(true);
  // 1.4.1: options load in the background – pick the first cluster once they arrive.
  const autoPickedRef = useRef(!!first);
  useEffect(() => {
    if (!autoPickedRef.current && first) { autoPickedRef.current = true; setClusterId(String(first.clusterId)); }
  }, [first]);
  const cluster = useMemo(() => options.find(item => String(item.clusterId) === String(clusterId)), [options, clusterId]);
  // 1.3.166: VMs from approved ISO images next to containers.
  const vmAllowed = String(cluster?.allowTypes || '').split(',').includes('vm');
  // 1.5.146: only sent by the backend in UPC with "Only for me"
  const customOptions = cluster?.custom || null;
  useEffect(() => { setLxcCustom(customOptions ? initialLxcCustom(customOptions) : null); }, [clusterId, !!customOptions]); // eslint-disable-line react-hooks/exhaustive-deps
  const isVm = vmAllowed && machineType === 'vm';
  const typeTemplates = (cluster?.templates || []).filter(item => (item.sourceType === 'iso') === isVm);
  // 1.4.3: images over the cluster disk limit are listed but disabled.
  const usableTemplates = typeTemplates.filter(item => !item.blockedReason);
  const selectedTemplate = typeTemplates.find(item => String(item.id) === String(form.templateProfileId));
  const diskMin = Math.max(4, Number(selectedTemplate?.minDiskGb) || 4);
  const diskMax = Math.min(cluster?.maxDiskGb || 64, 128);
  const memoryMaxGb = Math.max(Math.floor(Number(cluster?.maxMemoryMb || 1024) / 1024), 1);

  // A desktop VM needs more than 1 GB RAM – start with 2 GB (Windows: 4 GB) when possible.
  const isWindows = isVm && /^win/.test(String(selectedTemplate?.osKind || ''));
  useEffect(() => {
    const wanted = isWindows ? 4096 : 2048;
    if (isVm && memoryMaxGb * 1024 >= wanted) setForm(prev => (prev.memoryMb < wanted ? { ...prev, memoryMb: wanted } : prev));
  }, [isVm, isWindows, memoryMaxGb]);

  useEffect(() => {
    if (!selectedTemplate) return;
    setForm(prev => ({ ...prev, diskGb: clamp(prev.diskGb, diskMin, diskMax), memoryMb: clamp(prev.memoryMb, 1024, memoryMaxGb * 1024) }));
  }, [selectedTemplate?.id, diskMin, diskMax, memoryMaxGb]);

  useEffect(() => {
    if (!job || ['success', 'failed'].includes(job.status)) return undefined;
    const timer = setInterval(async () => {
      try {
        const res = await userApi.getProvisioningJob(job.id);
        setJob(res.data.job);
        if (res.data.job.status === 'success') onCreated?.();
      } catch (_) { /* keep last known state */ }
    }, 1000);
    return () => clearInterval(timer);
  }, [job, onCreated]);

  useEffect(() => {
    const list = eventListRef.current;
    if (!list || !followEventsRef.current) return;
    window.requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
  }, [job?.events?.length, job?.progress]);

  const handleEventScroll = () => {
    const list = eventListRef.current;
    if (!list) return;
    const distanceFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
    followEventsRef.current = distanceFromBottom < 36;
  };

  const setField = (field, value) => { setForm(prev => ({ ...prev, [field]: value })); setError(''); };
  const submit = async event => {
    event.preventDefault();
    if (!cluster) return setError(t.select);
    if (!form.templateProfileId) return setError(t.selectTemplate);
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(form.hostname)) return setError(language === 'de' ? 'Hostname: nur Kleinbuchstaben, Zahlen und Bindestriche.' : 'Hostname: lowercase letters, numbers and hyphens only.');
    if (!isVm && !cluster.hasDefaultPassword && form.rootPassword.length < 8) return setError(language === 'de' ? 'Das Root-Passwort muss mindestens 8 Zeichen lang sein.' : 'The root password must be at least 8 characters long.');
    try {
      setBusy(true); setError('');
      const useCustom = !isVm && customOptions && lxcCustom;
      const res = await userApi.createMachine({ clusterId: cluster.clusterId, type: isVm ? 'vm' : 'ct', ...form, rootPassword: isVm ? '' : form.rootPassword, ...(useCustom ? lxcCustomPayload(lxcCustom) : {}) });
      setJob(res.data.job);
      // 1.5.67: note the new machine in IP addresses; its IP follows once the job has one
      // 1.5.146: with a static IP from the form the entry gets its subnet mask and gateway too
      const staticNet = useCustom && lxcCustom.network.mode === 'static' ? { subnetMask: lxcCustom.network.subnet, gateway: lxcCustom.network.gateway } : {};
      if (ipamEnabled && ipamAuto && res.data.job?.id) userApi.addIpamEntry({ jobId: res.data.job.id, ...staticNet }).catch(() => null);
      onCreated?.();
    } catch (err) { setError(getErrorMessage(err, isVm ? t.vmFailed : (language === 'de' ? 'Container konnte nicht erstellt werden.' : 'Container could not be created.'))); }
    finally { setBusy(false); }
  };

  if (job) {
    const events = job.events || [];
    const jobIsVm = job.sourceType === 'iso';
    // 1.5.27: a clone job ("Server klonen") says so in the title
    const cloneTitle = job.cloneSourceResourceId ? (language === 'de' ? `${job.templateName || 'Server'} wird geklont` : `Cloning ${job.templateName || 'server'}`) : '';
    return <Frame title={cloneTitle || (jobIsVm ? t.vmQueued : t.queued)} onClose={onClose} className="create-machine-modal">
      <div className="provisioning-live-view">
        <div className="provisioning-progress-head"><strong>{job.hostname}</strong><span>{job.progress || 0}%</span></div>
        <SegmentBar value={job.progress || 0} label="Progress" className="progress-bar provisioning-progress" />
        <div className="provisioning-summary-chips"><span>{job.clusterName}</span><span>{job.templateName}</span>{job.vmid && <span>ID {job.vmid}</span>}{job.ip && <span>{job.ip}</span>}</div>
        {job.status === 'failed' && <div className="alert alert-danger">{t.failed}{job.error && <small className="provisioning-failure-detail">{translateMessage(job.error)}</small>}</div>}
        {job.status === 'success' && <div className="alert alert-success">{jobIsVm ? t.vmDone : t.done}</div>}
        {/* 1.4.6: the static network values right away, ready to copy. */}
        {jobIsVm && job.status === 'success' && job.resourceId ? <NetworkSetupPanel resourceId={job.resourceId} compact /> : null}
        <h3>{t.progress}</h3>
        <div className="provisioning-event-list" ref={eventListRef} onScroll={handleEventScroll}>
          {events.map(event => <div key={event.id} className={`provisioning-event event-${event.level}`}><span className="provisioning-event-dot" /><div><strong>{language === 'de' ? event.messageDe : event.messageEn}</strong><small>{new Date(String(event.createdAt).replace(' ', 'T') + 'Z').toLocaleTimeString(language === 'de' ? 'de-DE' : 'en-GB')}</small></div></div>)}
        </div>
        <div className="form-actions">
          {jobIsVm && job.status === 'success' && job.resourceId ? <button type="button" className="btn-secondary" onClick={() => openPortalTab(`/console/${job.resourceId}?start=1`)}>{t.openConsole}</button> : null}
          <button type="button" className="btn-primary" onClick={onClose}>{t.close}</button>
        </div>
      </div>
    </Frame>;
  }

  return <Frame title={isVm ? t.vmTitle : t.title} onClose={onClose} className="create-machine-modal">
    <form className="form-stack create-machine-form" onSubmit={submit}>
      {error && <div className="alert alert-danger">{translateMessage(error)}</div>}
      <label className="form-group"><span>{t.cluster}</span><PortalSelect value={clusterId} onChange={e => { setClusterId(e.target.value); setField('templateProfileId', ''); }}><option value="">{t.select}</option>{sortClusters(options).map(item => <option key={item.clusterId} value={item.clusterId} disabled={item.available === false}>{item.clusterName}{item.available === false ? ` · ${item.unavailableReason ? translateMessage(item.unavailableReason) : t.unavailable}` : ''}</option>)}</PortalSelect></label>
      {cluster && cluster.available !== false && vmAllowed ? (
        <label className="form-group create-machine-kind"><span>{language === 'de' ? 'Art' : 'Type'}</span>
          <PortalSelect value={isVm ? 'vm' : 'ct'} onChange={e => { setMachineType(e.target.value); setField('templateProfileId', ''); }}>
            <option value="ct">{t.typeCt}</option>
            <option value="vm">{t.typeVm}</option>
          </PortalSelect>
        </label>
      ) : null}
      {cluster && cluster.available !== false && <div className="provisioning-source-card create-machine-source-card"><div className="provisioning-mode-content">
        <label className="form-group"><span>{t.hostname}</span><input value={form.hostname} onChange={e => setField('hostname', e.target.value.toLowerCase())} placeholder="my-app" autoComplete="off" /></label>
        <label className="form-group"><span>{isVm ? t.iso : t.template}</span><PortalSelect value={form.templateProfileId} onChange={e => setField('templateProfileId', e.target.value)} disabled={!typeTemplates.length}><option value="" disabled hidden>{isVm ? t.selectIso : t.selectTemplate}</option>{typeTemplates.map(item => <option key={item.id} value={item.id} disabled={!!item.blockedReason}>{item.logoUrl ? <span className="template-option-logo"><AppIcon src={item.logoUrl} name={item.displayName || item.name} size={20} /></span> : null}{item.displayName || item.name}{isVm ? '' : ` · ${item.sourceType === 'lxc-template' ? t.prepared : t.archive}`}{item.blockedReason === 'disk' ? ` · ${t.needsDisk(item.minDiskGb, diskMax)}` : ''}</option>)}</PortalSelect>{!typeTemplates.length && <small className="hint-text">{isVm ? t.noIsos : t.noTemplates}</small>}{typeTemplates.some(item => item.blockedReason) ? <small className="hint-text">{t.diskBlockedHint}</small> : null}</label>
        {isVm ? <small className="hint-text">{t.vmHint}</small> : null}
        {isWindows ? <small className="hint-text">{t.winHint}</small> : null}{selectedTemplate?.description && <div className="template-selection-description">{selectedTemplate.description}</div>}
        {form.templateProfileId && <>
          <div className="slider-grid">
            <label className="form-group"><span>{t.cores} · {form.cores}</span><input className="resource-range" type="range" min="1" max={cluster.maxCores} value={form.cores} style={rangeStyle(form.cores, 1, cluster.maxCores)} onChange={e => setField('cores', Number(e.target.value))} /></label>
            <label className="form-group"><span>{t.ram} · {Math.round(Number(form.memoryMb) / 1024)} GB</span><input className="resource-range" type="range" min="1" max={memoryMaxGb} step="1" value={Math.round(Number(form.memoryMb) / 1024)} style={rangeStyle(Math.round(Number(form.memoryMb) / 1024), 1, memoryMaxGb)} onChange={e => setField('memoryMb', Number(e.target.value) * 1024)} /></label>
            {diskMax > diskMin ? (
              <label className="form-group"><span>{t.disk} · {form.diskGb} GB</span><input className="resource-range" type="range" min={diskMin} max={diskMax} step="1" value={form.diskGb} style={rangeStyle(form.diskGb, diskMin, diskMax)} onChange={e => setField('diskGb', snapWeighted(e.target.value, { min: diskMin, max: diskMax, minorStep: 2, majorStep: 8 }))} /></label>
            ) : (
              // 1.4.5: nothing to choose when minimum = limit – show the fixed size.
              <div className="form-group"><span>{t.disk} · {diskMin} GB</span><small className="hint-text">{t.diskFixed}</small></div>
            )}
          </div>
          {!isVm && <label className="form-group"><span>{t.password}</span><input type="password" value={form.rootPassword} onChange={e => setField('rootPassword', e.target.value)} placeholder={cluster.hasDefaultPassword ? t.defaultPassword : t.passwordHint} autoComplete="new-password" /></label>}
        </>}
      </div></div>}
      {cluster && cluster.available !== false && form.templateProfileId && !isVm && customOptions && lxcCustom ? <CreateLxcCustom custom={customOptions} value={lxcCustom} onChange={value => { setLxcCustom(value); setError(''); }} language={language} /> : null}
      {ipamEnabled ? <section className="task-form-section task-form-options"><h3 className="task-form-heading">{language === 'de' ? 'Optionen' : 'Options'}</h3><IpamAutoToggle value={ipamAuto} onChange={setIpamAuto} language={language} /></section> : null}
      <div className="form-actions"><button type="button" className="btn-secondary" onClick={onClose}>{t.cancel}</button><button type="submit" className="btn-primary" disabled={busy || !cluster || cluster.available === false || !usableTemplates.length}>{busy ? (isVm ? t.vmQueued : t.queued) : (isVm ? t.vmCreate : t.create)}</button></div>
    </form>
  </Frame>;
}
