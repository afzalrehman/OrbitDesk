import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Archive, Clock3, Download, HardDriveDownload, Mail, ShieldCheck, Upload } from "lucide-react";
import type { BackupStatus } from "../types";
import LocalBackups from "./LocalBackups";
import WorkspaceDialog from "./WorkspaceDialog";

const emptyStatus: BackupStatus = { email: "", automatic: false, lastEmailAt: "", lastError: "", busy: false };

export default function BackupPanel() {
  const [status, setStatus] = useState(emptyStatus);
  const [passphrase, setPassphrase] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState({ error: false, message: "" });

  useEffect(() => {
    let active = true;
    const refresh = () => void window.api.getBackupStatus().then((next) => {
      if (active) setStatus(next);
    }).catch((error) => {
      if (active) setFeedback({ error: true, message: String(error) });
    });
    refresh();
    const timer = window.setInterval(refresh, 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const run = async (label: string, action: () => Promise<string | undefined>, needsKey = true) => {
    if (busy || status.busy) return;
    if (needsKey && passphrase.length < 12) {
      setFeedback({ error: true, message: "Enter a backup passphrase of at least 12 characters." });
      return;
    }
    setBusy(label);
    setFeedback({ error: false, message: "" });
    try {
      const message = await action();
      if (message) setFeedback({ error: false, message });
    } catch (error) {
      setFeedback({ error: true, message: String(error).replace(/^Error invoking remote method '[^']+': Error: /, "") });
    } finally {
      await window.api.getBackupStatus().then(setStatus).catch(() => {});
      setBusy("");
    }
  };

  const connect = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const form = new FormData(event.currentTarget);
    void run("Connecting email", async () => {
      await window.api.connectBackupEmail({
        email: String(form.get("email")),
        host: String(form.get("host")),
        port: Number(form.get("port")),
        password: String(form.get("password")),
      });
      setConnecting(false);
      return "Email connected.";
    }, false);
  };

  const disabled = Boolean(busy) || status.busy;
  const feedbackElement = feedback.message && <p className={feedback.error ? "work-error" : "backup-success"}
    role={feedback.error ? "alert" : "status"}>{feedback.message}</p>;

  return (
    <section className="work-panel work-settings-section backup-panel" aria-labelledby="backup-heading">
      <header className="backup-heading">
        <div><h2 id="backup-heading"><Archive size={17} /> Backup &amp; restore</h2>
          <p className="work-muted">Save your projects, tasks, focus history, and attachments in an encrypted backup.</p></div>
        <ShieldCheck size={19} className="backup-icon" aria-hidden="true" />
      </header>
      <LocalBackups />
      <div className="backup-grid">
        <section className="backup-card">
          <h3><HardDriveDownload size={16} /> Backup file</h3>
          <p className="work-muted">For recovery after reinstalling Windows, keep a copy on another drive or in cloud storage.</p>
          <div className="backup-actions">
            <button type="button" className="work-button" disabled={disabled}
              onClick={() => void run("Saving backup", async () => await window.api.saveBackupFile(passphrase) ? "Backup file saved." : undefined)}>
              <Download size={15} /> Save backup file</button>
            <button type="button" className="work-button" disabled={disabled}
              onClick={() => void run("Restoring backup", async () => await window.api.restoreBackupFile(passphrase) ? "Backup restored. Reloading…" : undefined)}>
              <Upload size={15} /> Restore backup</button>
          </div>
        </section>
        <section className="backup-card">
          <h3><Mail size={16} /> Email backup</h3>
          {status.email ? <p className="backup-email" title={status.email}>{status.email}</p>
            : <p className="work-muted">Connect an email account to keep a copy in your inbox.</p>}
          <div className="backup-actions">
            {status.email ? <>
              <button type="button" className="work-button primary" disabled={disabled}
                onClick={() => void run("Emailing backup", async () => {
                  const { parts } = await window.api.emailBackup(passphrase);
                  return parts > 1 ? "Backup sent in " + parts + " parts. Keep all parts from the same backup." : "Backup sent to " + status.email + ".";
                })}><Mail size={15} /> Email backup now</button>
              <button type="button" className="work-button quiet" disabled={disabled}
                onClick={() => void run("Disconnecting email", async () => { await window.api.disconnectBackupEmail(); return "Email disconnected."; }, false)}>Disconnect</button>
            </> : <button type="button" className="work-button" disabled={disabled}
              onClick={() => { setFeedback({ error: false, message: "" }); setConnecting(true); }}><Mail size={15} /> Connect email</button>}
          </div>
          {status.email && <label className="backup-automatic">
            <input type="checkbox" checked={status.automatic} disabled={disabled}
              onChange={(event) => {
                const enabled = event.target.checked;
                void run("Saving schedule", async () => {
                  await window.api.setAutomaticBackup(enabled ? passphrase : null);
                  return enabled ? "Daily email backup enabled." : "Daily email backup paused.";
                }, enabled);
              }} />
            <Clock3 size={14} /> Email a backup daily while the app is running
          </label>}
          {status.lastEmailAt && <p className="work-muted">Last sent {new Date(status.lastEmailAt).toLocaleString()}</p>}
        </section>
      </div>
      <label className="backup-key">Backup passphrase
        <input type="password" autoComplete="off" value={passphrase} maxLength={256}
          placeholder="At least 12 characters" onChange={(event) => setPassphrase(event.target.value)} />
        <small>Keep it somewhere safe. You’ll need the same passphrase to restore. For split emails, select every numbered part together.</small>
      </label>
      {busy && <p className="work-muted" role="status">{busy}…</p>}
      {!connecting && feedbackElement}
      {!feedback.message && status.lastError && <p className="work-error" role="alert">{status.lastError}</p>}
      {connecting && <EmailConnectionDialog busy={disabled} onClose={() => { if (!disabled) setConnecting(false); }} onSubmit={connect}
        feedback={feedbackElement} />}
    </section>
  );
}

function EmailConnectionDialog({ busy, onClose, onSubmit, feedback }: {
  busy: boolean;
  onClose: () => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  feedback: React.ReactNode;
}) {
  return createPortal(
    <WorkspaceDialog title="Connect backup email" onClose={onClose}>
      <form className="work-form" onSubmit={onSubmit}>
        <p className="work-muted">Use your email provider’s SMTP details. Backups are sent to the same address.</p>
        <label>Email address<input type="email" name="email" required autoFocus autoComplete="username" /></label>
        <div className="work-form-row">
          <label>SMTP server<input name="host" placeholder="smtp.gmail.com" required /></label>
          <label className="backup-port">Port<input type="number" name="port" min={1} max={65535} defaultValue={587} required /></label>
        </div>
        <label>SMTP password or app password<input type="password" name="password" required autoComplete="current-password" /></label>
        {feedback}
        <div className="work-actions"><button type="submit" className="work-button primary" disabled={busy}>{busy ? "Verifying…" : "Verify & connect"}</button></div>
      </form>
    </WorkspaceDialog>, document.body
  );
}
