import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { homePathFor } from '../components/AdminModeSwitch';
import { useAuth } from '../context/AuthContext';
import { authApi, getErrorMessage } from '../services/api';
import { UpcWord } from '../components/BrandLogo'; // 1.5.158
import { storeLanguage } from '../components/LanguageSwitch';
import { resetTheme } from '../utils/theme';
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon, CloseIcon } from '../components/Icons';

// 1.5.46: the first-time setup is a step-by-step assistant: administrator, Proxmox cluster,
// email delivery, summary. Each step is checked before "Next"; the Proxmox and SMTP steps run
// their connection test when "Next" is pressed. The backend (POST /api/auth/setup) is unchanged
// and still tests everything again before it writes.
// 1.5.48: English only, no language choice.
// 1.5.49: rebuilt in the "UPC" design kit (neon on black). Every step explains
// what it is for, and an info panel says where the values come from (Proxmox API token, SMTP).
// The first step asks how the portal is used: shared with friends, or only for yourself
// (then users, groups and self-service are hidden; changeable later under Admin · Settings).

const initialAdmin = { name: '', email: '', password: '', passwordRepeat: '' };
const initialCluster = { name: '', url: '', apiToken: '' };
const initialSmtp = { smtpHost: '', smtpPort: '587', smtpUser: '', smtpPassword: '' };

const T = {
  eyebrow: 'First-time setup',
  intro: 'Connect your Proxmox server and get the portal ready. It takes about five minutes. Every step is checked before you move on, and you can go back at any time.',
  needTitle: 'You need',
  need: [
    'A decision: share with friends, or only for you',
    'An email address and a password for your admin account',
    'The address of your Proxmox web interface',
    'A Proxmox API token (the assistant shows you how)',
    'The SMTP details of a mailbox that sends the portal emails'
  ],
  stepOf: (n, total) => `Step ${String(n).padStart(2, '0')} of ${String(total).padStart(2, '0')}`,
  back: 'Back',
  next: 'Next',
  checkNext: 'Check and continue',
  checking: 'Checking',
  test: 'Test',
  testing: 'Testing',
  testOk: { proxmox: 'Connection to Proxmox works.', smtp: 'Sign in at the mail server works.' },
  finish: 'Finish setup',
  finishing: 'Finishing setup',
  edit: 'Change',
  verified: 'Connection checked',
  close: 'Close',
  steps: {
    usage: {
      label: 'Usage',
      title: 'How will you use the portal?',
      text: 'Choose whether you share your Proxmox with friends or keep it for yourself. This only decides what the portal shows. You can change it later under Admin · Settings, nothing is lost.'
    },
    admin: {
      label: 'Administrator',
      title: 'Create your admin account',
      text: 'This is the first account of the portal. It manages clusters, users and every server. You sign in with it when the setup is done.'
    },
    adminExisting: {
      label: 'Administrator',
      title: 'Sign in as administrator',
      text: 'An administrator already exists, the setup was started before. Enter its email address and password to continue where you left off.'
    },
    proxmox: {
      label: 'Proxmox',
      title: 'Connect Proxmox',
      text: 'The portal talks to Proxmox through its API with an API token. A single node works as well as a whole cluster. Test checks the connection; Next only continues once it works.'
    },
    smtp: {
      label: 'Email',
      title: 'Set up email delivery',
      text: 'The portal sends invitations, password reset links and alerts by email. Enter the SMTP details of the mailbox that should send them. Test checks the sign in at the mail server; Next only continues once it works.'
    },
    done: {
      label: 'Finish',
      title: 'Check and finish',
      text: 'Everything is checked. Look over your entries, then finish the setup. You are signed in right away.'
    }
  },
  fields: {
    name: 'Name', nameHelp: 'Shown in the portal and in emails.',
    email: 'Email', emailHelp: 'You sign in with it. Password reset links go here.',
    password: 'Password', passwordHelp: 'At least 8 characters.',
    passwordRepeat: 'Repeat password',
    clusterName: 'Cluster name', clusterNameHelp: 'Any name, it is only shown in the portal. Example: Home lab.',
    url: 'Proxmox address', urlHelp: 'The address you open Proxmox with in the browser, with port. Self-signed certificates are fine.',
    apiToken: 'API token', apiTokenHelp: 'User, token ID and secret, for example root@pam!upc=<secret>',
    smtpHost: 'SMTP server', smtpHostHelp: 'Host name of the outgoing mail server.',
    smtpPort: 'Port', smtpPortHelp: '587 for STARTTLS, 465 for SSL.',
    smtpUser: 'User', smtpUserHelp: 'Usually the full email address. Mails are sent from it.',
    smtpPassword: 'Password', smtpPasswordHelp: 'With two-factor sign-in this is often an app password.'
  },
  errors: {
    name: 'Please enter a name.',
    email: 'Please enter a valid email address.',
    password: 'The password needs at least 8 characters.',
    passwordLogin: 'Please enter the password.',
    passwordRepeat: 'The passwords do not match.',
    clusterName: 'Please enter a cluster name.',
    url: 'Please enter the address starting with http:// or https://.',
    apiToken: 'Please enter the API token.',
    apiTokenFormat: 'Put user, token ID and secret together: root@pam!upc=<secret>',
    smtpHost: 'Please enter the SMTP server.',
    smtpPort: 'Please enter a port between 1 and 65535.',
    smtpUser: 'Please enter the SMTP user.',
    smtpPassword: 'Please enter the SMTP password.',
    proxmoxFailed: 'The Proxmox connection test failed.',
    smtpFailed: 'The SMTP connection test failed.',
    setupFailed: 'Setup failed.'
  },
  usage: {
    shared: { title: 'Share with friends', tag: 'Multi user', text: 'Invite friends and give them servers, containers, VMs and apps. With users, groups, self-service and access rights.', points: ['Users and groups', 'Share servers and apps', 'Self-service for friends'] },
    personal: { title: 'Only for me', tag: 'Single user', text: 'A clean cockpit for your own Proxmox. Everything about users, groups and sharing is hidden.', points: ['No users or groups', 'No firewall rules on your servers', 'Switch to sharing any time'] }
  },
  summary: { mode: 'Mode', account: 'Account', cluster: 'Cluster', server: 'Server', user: 'User' }
};

// Info panel per step: where the values come from and how to create them.
function StepInfo({ step, adminExists, mode }) {
  if (step === 'usage') {
    return (
      <aside className="nx-info" aria-label="Info">
        <span className="nx-info-tag">Info</span>
        <div className="nx-info-body">
          <h3>What changes with this choice?</h3>
          <ul>
            <li><b>Only for me:</b> these parts are hidden. You manage your nodes, servers, containers, VMs and apps alone.</li>
            <li><b>Share with friends:</b> the menu shows Users, Groups and Self-service. You invite people by email and decide which servers, apps and resources each of them gets.</li>
          </ul>
          <p className="nx-info-sub">Not sure? Start with <b>Only for me</b>. Switching to sharing later under <b>Admin</b> · <b>Settings</b> takes one click, and nothing is deleted when you switch back.</p>
        </div>
      </aside>
    );
  }
  if (step === 'admin') {
    return (
      <aside className="nx-info" aria-label="Info">
        <span className="nx-info-tag">Info</span>
        <div className="nx-info-body">
          <h3>{adminExists ? 'Why sign in again?' : 'What is this account for?'}</h3>
          {adminExists ? (
            <p>The setup was interrupted after the administrator was created. Only this account may finish it, so nobody else can take over the portal in the meantime.</p>
          ) : (
            <>
              <p>The first administrator can do everything in the portal: add clusters, invite users, create and share servers, containers, VMs and apps.</p>
              <ul>
                <li>Use a mailbox you can read. Password reset links are sent there.</li>
                <li>Choose a strong password. Later you can turn on two-factor sign-in under Settings.</li>
                <li>More people, for example friends you share servers with, are added later under Users.</li>
              </ul>
            </>
          )}
        </div>
      </aside>
    );
  }
  if (step === 'proxmox') {
    return (
      <aside className="nx-info" aria-label="How to create a Proxmox API token">
        <span className="nx-info-tag">How to</span>
        <div className="nx-info-body">
          <h3>Create a Proxmox API token</h3>
          <ol>
            <li>Open the Proxmox web interface, for example <code>https://192.168.1.10:8006</code>, and sign in as <code>root</code>.</li>
            <li>Go to <b>Datacenter</b> · <b>Permissions</b> · <b>API Tokens</b> and click <b>Add</b>.</li>
            <li>User <code>root@pam</code>, Token ID for example <code>upc</code>. Untick <b>Privilege Separation</b>, so the token gets the rights of the user. Click <b>Add</b>.</li>
            <li>Copy the <b>Token ID</b> and the <b>Secret</b> right away. Proxmox shows the secret only once.</li>
            <li>Put the three parts together and paste them into the field: user, <code>!</code>, token ID, <code>=</code>, secret. For example <code>root@pam!upc=&lt;secret&gt;</code></li>
          </ol>
          <p className="nx-info-sub">Or in the shell of a node:</p>
          <pre className="nx-code">pveum user token add root@pam upc --privsep 0</pre>
          <p className="nx-info-sub">Prefer fewer rights? Create your own user under <b>Permissions</b> · <b>Users</b> and give it the role <code>PVEVMAdmin</code> or <code>Administrator</code> on <code>/</code>. A read-only token works too, but then the portal cannot start, stop or create servers.</p>
          <p className="nx-info-sub">In a cluster the address of any node is enough. The portal finds the other nodes itself.</p>
        </div>
      </aside>
    );
  }
  if (step === 'smtp') {
    return (
      <aside className="nx-info" aria-label="Where to find the SMTP details">
        <span className="nx-info-tag">How to</span>
        <div className="nx-info-body">
          <h3>Where do I find the SMTP details?</h3>
          <p>Your mail provider lists them in its help, usually under <b>SMTP</b>, <b>outgoing mail</b> or <b>mail client setup</b>.</p>
          <ul>
            <li><b>Port</b> <code>587</code> with STARTTLS is the usual choice, <code>465</code> uses SSL.</li>
            <li><b>User</b> is mostly the full email address of the mailbox.</li>
            <li><b>App password:</b> with two-factor sign-in many providers need an app password instead of your normal password. You create it in the security settings of your mail account.</li>
            <li><b>Gmail</b> for example: server <code>smtp.gmail.com</code>, port <code>587</code>, an app password from your Google account under Security.</li>
            <li><b>Own mail server:</b> its host name and a mailbox that may send.</li>
          </ul>
          <p className="nx-info-sub">Tip: use a separate mailbox such as <code>portal@your-domain</code>, so portal mails are easy to recognize.</p>
        </div>
      </aside>
    );
  }
  return (
    <aside className="nx-info" aria-label="What happens next">
      <span className="nx-info-tag">Next</span>
      <div className="nx-info-body">
        <h3>What happens next?</h3>
        <ol>
          <li>The portal saves your entries and signs you in as administrator.</li>
          <li>Your servers, containers and VMs from Proxmox appear under <b>Server</b>.</li>
          {mode === 'shared' ? <li>Invite friends under <b>Users</b> and share servers or apps with them.</li> : <li>Want to share later? Turn on sharing under <b>Admin</b> · <b>Settings</b>.</li>}
          <li>Optional: install the Tiks on your nodes for self-service, and connect Pangolin for public access.</li>
        </ol>
      </div>
    </aside>
  );
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const signature = (value) => JSON.stringify(value);

function Field({ label, help, error, wide, code, children }) {
  return (
    <label className={`nx-field${error ? ' invalid' : ''}${wide ? ' wide' : ''}${code ? ' code' : ''}`}>
      <span>{label}</span>
      {children}
      {error ? <small className="nx-field-error">{error}</small> : help ? <small>{help}</small> : null}
    </label>
  );
}

export default function Setup() {
  // 1.5.127: no theme choice in the setup; every portal starts with Neon (Settings › Appearance later).
  useEffect(() => { resetTheme(); }, []);
  const navigate = useNavigate();
  const { setup, setupStatus } = useAuth();
  useEffect(() => { storeLanguage('en', { persist: false }); }, []);
  const t = T;

  const adminExists = Boolean(setupStatus?.adminConfigured);
  // 1.5.156: an edition with "shared-only" always runs as "Share with friends": no usage step
  const [sharedOnly, setSharedOnly] = useState(false);
  useEffect(() => {
    let active = true;
    fetch('/api/edition', { credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (active && Array.isArray(data?.features) && data.features.includes('shared-only')) setSharedOnly(true); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const steps = useMemo(() => {
    const list = sharedOnly ? ['admin'] : ['usage', 'admin'];
    if (!setupStatus?.proxmoxConfigured) list.push('proxmox');
    if (!setupStatus?.smtpConfigured) list.push('smtp');
    list.push('done');
    return list;
  }, [setupStatus?.proxmoxConfigured, setupStatus?.smtpConfigured, sharedOnly]);

  const [index, setIndex] = useState(0);
  const [reached, setReached] = useState(0);
  const [admin, setAdmin] = useState(initialAdmin);
  const [cluster, setCluster] = useState(initialCluster);
  const [smtp, setSmtp] = useState(initialSmtp);
  const [mode, setMode] = useState('');
  useEffect(() => { if (sharedOnly) setMode('shared'); }, [sharedOnly]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // signature of the values that passed the connection test; a change needs a new test
  const [verified, setVerified] = useState({ proxmox: '', smtp: '' });

  const step = steps[Math.min(index, steps.length - 1)];
  const stepText = step === 'admin' && adminExists ? t.steps.adminExisting : t.steps[step];
  const credentials = { adminEmail: admin.email.trim(), adminPassword: admin.password };

  const update = (setter, key) => (field) => (event) => {
    const value = event.target.value;
    setter((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => (current[field] ? { ...current, [field]: '' } : current));
    if (key) { setVerified((current) => ({ ...current, [key]: '' })); setError(''); }
  };

  const validate = () => {
    const e = {};
    if (step === 'usage' && !mode) e.mode = 'Please choose how you will use the portal.';
    if (step === 'admin') {
      if (!adminExists && !admin.name.trim()) e.name = t.errors.name;
      if (!EMAIL_PATTERN.test(admin.email.trim())) e.email = t.errors.email;
      if (adminExists) {
        if (!admin.password) e.password = t.errors.passwordLogin;
      } else {
        if (admin.password.length < 8) e.password = t.errors.password;
        else if (admin.password !== admin.passwordRepeat) e.passwordRepeat = t.errors.passwordRepeat;
      }
    }
    if (step === 'proxmox') {
      if (!cluster.name.trim()) e.clusterName = t.errors.clusterName;
      if (!/^https?:\/\/\S+$/i.test(cluster.url.trim())) e.url = t.errors.url;
      if (!cluster.apiToken.trim()) e.apiToken = t.errors.apiToken;
      else if (!/^[^\s!=]+@[^\s!=]+![^\s!=]+=\S+$/.test(cluster.apiToken.trim())) e.apiToken = t.errors.apiTokenFormat;
    }
    if (step === 'smtp') {
      const port = Number(String(smtp.smtpPort).trim());
      if (!smtp.smtpHost.trim()) e.smtpHost = t.errors.smtpHost;
      if (!Number.isInteger(port) || port < 1 || port > 65535) e.smtpPort = t.errors.smtpPort;
      if (!smtp.smtpUser.trim()) e.smtpUser = t.errors.smtpUser;
      if (!smtp.smtpPassword) e.smtpPassword = t.errors.smtpPassword;
    }
    setFieldErrors(e);
    return Object.values(e).every((value) => !value);
  };

  const goTo = (target) => {
    setError('');
    setFieldErrors({});
    setIndex(target);
    setReached((current) => Math.max(current, target));
  };

  // A wrong login of an existing administrator is reported by the test routes: back to step 1.
  const handleTestError = (err, fallback) => {
    if (adminExists && err?.response?.status === 401) {
      setIndex(steps.indexOf('admin'));
      setFieldErrors({ password: getErrorMessage(err, fallback) });
      return;
    }
    setError(getErrorMessage(err, fallback));
  };

  const runTest = async (force = false) => {
    if (step === 'proxmox') {
      const sig = signature(cluster);
      if (!force && verified.proxmox === sig) return true;
      await authApi.setupTestProxmox({ proxmoxName: cluster.name.trim(), proxmoxUrl: cluster.url.trim(), proxmoxApiToken: cluster.apiToken.trim(), ...credentials });
      setVerified((current) => ({ ...current, proxmox: sig }));
      return true;
    }
    if (step === 'smtp') {
      const sig = signature(smtp);
      if (!force && verified.smtp === sig) return true;
      await authApi.setupTestSmtp({ ...smtp, ...credentials });
      setVerified((current) => ({ ...current, smtp: sig }));
      return true;
    }
    return true;
  };

  const finish = async () => {
    setBusy(true);
    setError('');
    try {
      const user = await setup(admin, { ...cluster, name: cluster.name.trim(), url: cluster.url.trim(), apiToken: cluster.apiToken.trim() }, smtp, mode || 'shared');
      navigate(homePathFor(user));
    } catch (err) {
      const message = err.message || t.errors.setupFailed;
      // problems with the account belong to step 1, so the person lands where it can be fixed
      if (/admin|password|passwort|already exists|existiert/i.test(message)) {
        setIndex(steps.indexOf('admin'));
        setFieldErrors(adminExists ? { password: message } : { email: message });
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const next = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (step === 'done') { finish(); return; }
    if (!validate()) return;
    setBusy(true);
    setError('');
    try {
      await runTest();
      goTo(index + 1);
    } catch (err) {
      handleTestError(err, step === 'proxmox' ? t.errors.proxmoxFailed : t.errors.smtpFailed);
    } finally {
      setBusy(false);
    }
  };

  // 1.5.65: separate Test button; Next still runs the test when the values were not tested yet
  const test = async () => {
    if (busy || !validate()) return;
    setBusy('test');
    setError('');
    try {
      await runTest(true);
    } catch (err) {
      handleTestError(err, step === 'proxmox' ? t.errors.proxmoxFailed : t.errors.smtpFailed);
    } finally {
      setBusy(false);
    }
  };

  const hasTest = step === 'proxmox' || step === 'smtp';
  const needsTest = (step === 'proxmox' && verified.proxmox !== signature(cluster))
    || (step === 'smtp' && verified.smtp !== signature(smtp));
  const primaryLabel = step === 'done'
    ? (busy ? t.finishing : t.finish)
    : busy === true ? t.checking : t.next;

  // a step counts as done once it was passed and, for the tests, still matches the tested values
  const stepOk = (key) => (key === 'proxmox' ? verified.proxmox === signature(cluster)
    : key === 'smtp' ? verified.smtp === signature(smtp) : true);
  const isDone = (key, i) => key !== 'done' && i !== index && i < Math.max(reached, index) && stepOk(key);

  return (
    <div className="nx-setup">
      <aside className="nx-setup-side">
        <span className="nx-eyebrow neon">{t.eyebrow}</span>
        <h1 aria-label="UPC Setup"><UpcWord /><em>Setup</em></h1>
        <p className="nx-soft">{t.intro}</p>
        <div className="nx-need">
          <span className="nx-eyebrow">{t.needTitle}</span>
          <ul>
            {t.need.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
        <div className="nx-setup-sys">
          <div className="nx-sys-line"><span>Steps</span><span>{String(steps.length).padStart(2, '0')}</span></div>
          <div className="nx-sys-line"><span>Language</span><span>English</span></div>
          <div className="nx-sys-line"><span>Status</span><b>Not set up</b></div>
        </div>
      </aside>

      <main className="nx-setup-main">
        <form className="nx-setup-form" onSubmit={next} noValidate>
          <ol className="nx-steps" style={{ '--n': steps.length }} aria-label={t.eyebrow}>
            {steps.map((key, i) => {
              const label = key === 'admin' && adminExists ? t.steps.adminExisting.label : t.steps[key].label;
              const done = isDone(key, i);
              const current = i === index;
              const clickable = !busy && !current && i < index;
              return (
                <li key={key} data-state={current ? 'current' : done ? 'done' : undefined} aria-current={current ? 'step' : undefined}>
                  <button type="button" onClick={() => clickable && goTo(i)} disabled={!clickable} tabIndex={clickable ? 0 : -1}>
                    <span className="k">{done ? <CheckIcon size={12} /> : null}{String(i + 1).padStart(2, '0')}</span>
                    <span className="t">{label}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <header className="nx-step-head">
            <span className="nx-eyebrow">{t.stepOf(index + 1, steps.length)}</span>
            <h2>{stepText.title}</h2>
            <p>{stepText.text}</p>
          </header>

          <div className="nx-step-body glitch-in" key={step}>
            <div className="nx-step-fields">
              {step === 'usage' ? (
                <div className="nx-choice" role="radiogroup" aria-label={t.steps.usage.title}>
                  {/* 1.5.64: the recommended choice first */}
                  {['personal', 'shared'].map((key) => {
                    const item = t.usage[key];
                    const selected = mode === key;
                    return (
                      <button key={key} type="button" role="radio" aria-checked={selected} className={`nx-choice-tile${selected ? ' selected' : ''}`} onClick={() => { setMode(key); setFieldErrors({}); }}>
                        <span className="nx-choice-top"><span className="nx-choice-tag">{item.tag}</span><span className="nx-choice-mark" aria-hidden="true">{selected ? <CheckIcon size={14} /> : null}</span></span>
                        <strong>{item.title}</strong>
                        <span className="nx-choice-text">{item.text}</span>
                        <ul>{item.points.map((point) => <li key={point}>{point}</li>)}</ul>
                      </button>
                    );
                  })}
                  {fieldErrors.mode ? <small className="nx-field-error nx-choice-error">{fieldErrors.mode}</small> : null}
                </div>
              ) : null}

              {step === 'admin' ? (
                <div className="nx-grid-2">
                  {!adminExists ? (
                    <Field label={t.fields.name} help={t.fields.nameHelp} error={fieldErrors.name}>
                      <input value={admin.name} onChange={update(setAdmin)('name')} autoComplete="name" autoFocus />
                    </Field>
                  ) : null}
                  <Field label={t.fields.email} help={adminExists ? '' : t.fields.emailHelp} error={fieldErrors.email}>
                    <input type="email" value={admin.email} onChange={update(setAdmin)('email')} autoComplete="username" autoFocus={adminExists} />
                  </Field>
                  <Field label={t.fields.password} help={adminExists ? '' : t.fields.passwordHelp} error={fieldErrors.password}>
                    <input type="password" value={admin.password} onChange={update(setAdmin)('password')} autoComplete={adminExists ? 'current-password' : 'new-password'} />
                  </Field>
                  {!adminExists ? (
                    <Field label={t.fields.passwordRepeat} error={fieldErrors.passwordRepeat}>
                      <input type="password" value={admin.passwordRepeat} onChange={update(setAdmin)('passwordRepeat')} autoComplete="new-password" />
                    </Field>
                  ) : null}
                </div>
              ) : null}

              {step === 'proxmox' ? (
                <div className="nx-grid-2">
                  <Field label={t.fields.clusterName} help={t.fields.clusterNameHelp} error={fieldErrors.clusterName}>
                    <input value={cluster.name} onChange={update(setCluster, 'proxmox')('name')} placeholder="Home lab" autoFocus />
                  </Field>
                  <Field label={t.fields.url} help={t.fields.urlHelp} error={fieldErrors.url} code>
                    <input value={cluster.url} onChange={update(setCluster, 'proxmox')('url')} placeholder="https://192.168.1.10:8006" inputMode="url" spellCheck={false} />
                  </Field>
                  <Field label={t.fields.apiToken} help={t.fields.apiTokenHelp} error={fieldErrors.apiToken} wide code>
                    <input value={cluster.apiToken} onChange={update(setCluster, 'proxmox')('apiToken')} placeholder="root@pam!upc=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" spellCheck={false} autoComplete="off" />
                  </Field>
                </div>
              ) : null}

              {step === 'smtp' ? (
                <div className="nx-grid-2">
                  <Field label={t.fields.smtpHost} help={t.fields.smtpHostHelp} error={fieldErrors.smtpHost} code>
                    <input value={smtp.smtpHost} onChange={update(setSmtp, 'smtp')('smtpHost')} placeholder="smtp.example.com" spellCheck={false} autoFocus />
                  </Field>
                  <Field label={t.fields.smtpPort} help={t.fields.smtpPortHelp} error={fieldErrors.smtpPort} code>
                    <input value={smtp.smtpPort} onChange={update(setSmtp, 'smtp')('smtpPort')} inputMode="numeric" />
                  </Field>
                  <Field label={t.fields.smtpUser} help={t.fields.smtpUserHelp} error={fieldErrors.smtpUser}>
                    <input value={smtp.smtpUser} onChange={update(setSmtp, 'smtp')('smtpUser')} placeholder="portal@example.com" autoComplete="off" spellCheck={false} />
                  </Field>
                  <Field label={t.fields.smtpPassword} help={t.fields.smtpPasswordHelp} error={fieldErrors.smtpPassword}>
                    <input type="password" value={smtp.smtpPassword} onChange={update(setSmtp, 'smtp')('smtpPassword')} autoComplete="new-password" />
                  </Field>
                </div>
              ) : null}

              {step === 'done' ? (
                <div className="nx-summary">
                  {steps.filter((key) => key !== 'done').map((key) => {
                    const i = steps.indexOf(key);
                    const rows = key === 'usage'
                      ? [[t.summary.mode, t.usage[mode || 'shared'].title]]
                      : key === 'admin'
                      ? (adminExists ? [[t.summary.account, admin.email]] : [[t.fields.name, admin.name], [t.fields.email, admin.email]])
                      : key === 'proxmox'
                        ? [[t.summary.cluster, cluster.name], [t.fields.url, cluster.url]]
                        : [[t.summary.server, `${smtp.smtpHost}:${smtp.smtpPort}`], [t.summary.user, smtp.smtpUser]];
                    const label = key === 'admin' && adminExists ? t.steps.adminExisting.label : t.steps[key].label;
                    return (
                      <section key={key} className="nx-summary-group">
                        <div className="nx-summary-head">
                          <span className="nx-idx">{String(i + 1).padStart(2, '0')}</span>
                          <h3>{label}</h3>
                          {key === 'proxmox' || key === 'smtp' ? <span className="nx-status ok">{t.verified}</span> : null}
                          <button type="button" className="nx-btn ghost sm" onClick={() => goTo(i)} disabled={Boolean(busy)}>{t.edit}</button>
                        </div>
                        <dl className="nx-kv">
                          {rows.map(([dt, dd]) => (<React.Fragment key={dt}><dt>{dt}</dt><dd>{dd}</dd></React.Fragment>))}
                        </dl>
                      </section>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <StepInfo step={step} adminExists={adminExists} mode={mode} />
          </div>

          {hasTest && !needsTest && !error ? (
            <div className="nx-alert ok" role="status">
              <span className="tag">OK</span>
              <span className="msg">{t.testOk[step]}</span>
            </div>
          ) : null}

          {error ? (
            <div className="nx-alert bad" role="alert" data-persistent="true">
              <span className="tag">Error</span>
              <span className="msg">{error}</span>
              <button type="button" className="nx-icon-btn" onClick={() => setError('')} aria-label={t.close}><CloseIcon size={16} /></button>
            </div>
          ) : null}

          <footer className="nx-actions">
            {index > 0 ? (
              <button type="button" className="nx-btn ghost" onClick={() => goTo(index - 1)} disabled={Boolean(busy)}><ArrowLeftIcon size={18} />{t.back}</button>
            ) : null}
            <span className="nx-spacer" />
            {hasTest ? (
              <button type="button" className="nx-btn" onClick={test} disabled={Boolean(busy)}>
                {busy === 'test' ? <span className="nx-spinner" aria-hidden="true" /> : null}
                {busy === 'test' ? t.testing : t.test}
              </button>
            ) : null}
            <button type="submit" className="nx-btn primary" disabled={Boolean(busy)}>
              {busy === true ? <span className="nx-spinner" aria-hidden="true" /> : null}
              {primaryLabel}
              {busy !== true ? <ChevronRightIcon size={18} /> : null}
            </button>
          </footer>
        </form>
      </main>
    </div>
  );
}
