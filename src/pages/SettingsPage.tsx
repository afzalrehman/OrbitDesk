import { useEffect, useState } from "react";
import { Save, Send, Mail, Sliders, Loader2, CheckCircle2, ShieldAlert, Wand2, Plus, Trash2, Power, Sun, Moon } from "lucide-react";
import type { AppSettings, AutoRule, Project } from "../types";
import type { Theme } from "../utils/theme";
import { UpdatePanel, useUpdates } from "../components/UpdatePanel";
import BackupPanel from "../components/BackupPanel";

export default function SettingsPage({
  projects = [],
  theme,
  onThemeChange,
  onSettingsChanged,
}: {
  projects?: Project[];
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  onSettingsChanged?: () => void;
}) {
  const updates=useUpdates();
  const [form, setForm] = useState<AppSettings | null>(null);
  const [rules, setRules] = useState<AutoRule[]>([]);
  const [newKeyword, setNewKeyword] = useState("");
  const [newRuleProjectId, setNewRuleProjectId] = useState<number>(projects[0]?.id || 1);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    Promise.all([window.api.getSettings(), window.api.listAutoRules()]).then(([cfg, r]) => {
      setForm(cfg);
      setRules(r);
    });
  }, []);

  const handleAddRule = async () => {
    if (!newKeyword.trim()) return;
    const pid = newRuleProjectId || projects[0]?.id;
    if (!pid) return;
    await window.api.createAutoRule({ keyword: newKeyword.trim(), project_id: pid });
    setNewKeyword("");
    setRules(await window.api.listAutoRules());
  };

  const handleDeleteRule = async (id: number) => {
    await window.api.deleteAutoRule(id);
    setRules(await window.api.listAutoRules());
  };

  if (!form) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await window.api.saveSettings(form);
      setForm(updated);
      onSettingsChanged?.();
      setFeedback({ ok: true, text: "Settings saved." });
    } catch(error) {
      setFeedback({ok:false,text:String(error)});
    } finally {
      setSaving(false);
    }
  };

  const handleTestEmail = async () => {
    setSending(true);
    setFeedback(null);
    try {
      await window.api.saveSettings(form);
      const res = await window.api.sendReportNow();
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="utility-page preferences space-y-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-50 tracking-tight">Settings</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Manage your workspace, backups and notifications.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#111827] text-xs font-bold transition-colors disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Save Settings
        </button>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 px-4 py-3 rounded-xl text-xs border ${
            feedback.ok
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/30 text-rose-300"
          }`}
        >
          {feedback.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <nav className="settings-jump" aria-label="Settings sections">
        {Object.entries({Appearance:".work-settings-section",Backups:".backup-panel",Tracking:".preferences > .bg-slate-900",Alerts:".reminder-settings",Rules:".preferences > .bg-slate-900:nth-last-child(2)",Email:".preferences > .bg-slate-900:last-child"}).map(([name,selector]) =>
          <button type="button" key={name} onClick={() => document.querySelector(selector)?.scrollIntoView({block:"start"})}>{name}</button>)}
      </nav>
      <section className="work-panel work-settings-section">
        <div className="work-settings-heading">
          <h2>Appearance</h2>
          <div className="work-actions" aria-label="Color theme">
            <button type="button" className="work-button quiet" aria-pressed={theme === "light"} onClick={() => onThemeChange("light")}><Sun size={15} /> Light</button>
            <button type="button" className="work-button quiet" aria-pressed={theme === "dark"} onClick={() => onThemeChange("dark")}><Moon size={15} /> Dark</button>
          </div>
        </div>
      </section>

      <UpdatePanel state={updates} settings/>
      <BackupPanel />

      {/* Tracker Settings */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-50">
          <Sliders className="w-4 h-4 text-cyan-400" />
          Focus &amp; Screen Tracking
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Auto-stop after idle (min)</label>
            <input
              type="number"
              min={0}
              max={60}
              value={form.idle_threshold_minutes}
              onChange={(e) => setForm({ ...form, idle_threshold_minutes: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
            <p className="text-[11px] text-slate-500 mt-1">0 disables idle auto-stop.</p>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Pomodoro Focus (min)</label>
            <input
              type="number"
              min={5}
              max={120}
              value={form.pomodoro_minutes}
              onChange={(e) => setForm({ ...form, pomodoro_minutes: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Pomodoro Break (min)</label>
            <input
              type="number"
              min={1}
              max={30}
              value={form.pomodoro_break_minutes}
              onChange={(e) => setForm({ ...form, pomodoro_break_minutes: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.track_active_window}
              onChange={(e) => setForm({ ...form, track_active_window: e.target.checked })}
              className="w-4 h-4 accent-cyan-500 rounded"
            />
            <span className="text-xs text-slate-200">
              Track the active app and window title for activity reports
            </span>
          </label>

          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.auto_launch}
              onChange={(e) => setForm({ ...form, auto_launch: e.target.checked })}
              className="w-4 h-4 accent-cyan-500 rounded"
            />
            <span className="text-xs text-slate-200 flex items-center gap-1.5">
              <Power className="w-3.5 h-3.5 text-emerald-400" />
              Open OrbitDesk at Windows sign-in
            </span>
          </label>
        </div>
      </div>

      <section className="work-panel work-settings-section reminder-settings">
        <div className="local-line">
          <label><input role="switch" type="checkbox" checked={form.daily_reminder}
            onChange={e=>setForm({...form,daily_reminder:e.target.checked,auto_launch:e.target.checked || form.auto_launch})}/> Daily task briefing</label>
          <button type="button" className="work-button" onClick={()=>void window.api.previewReminder("daily")}>Preview briefing</button>
        </div>
        <p>Once a day at sign-in or first use. See pending tasks for today, overdue work and yesterday's completions.</p>
        {!form.auto_launch && form.daily_reminder && <p>Enable “Open OrbitDesk at Windows sign-in” above for startup reminders.</p>}
      </section>
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-50">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            App &amp; website alerts
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={form.distraction_alerts_enabled}
              onChange={(e) => setForm({ ...form, distraction_alerts_enabled: e.target.checked })}
              className="w-4 h-4 accent-cyan-500 rounded"
            />
            Enable alerts
          </label>
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1.5">
            Match an active app name or window title (comma-separated)
          </label>
          <input
            value={form.distraction_keywords}
            onChange={(e) => setForm({ ...form, distraction_keywords: e.target.value })}
            placeholder="youtube,instagram,facebook,twitter,tiktok,netflix,reddit"
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50 font-mono"
          />
        </div>
        <div className="reminder-settings">
          <div className="work-actions flex-wrap">
            <select aria-label="When to show focus alerts" disabled={!form.distraction_alerts_enabled} value={form.focus_alerts_only?"focus":"always"}
              onChange={e=>setForm({...form,focus_alerts_only:e.target.value==="focus"})}>
              <option value="always">Whenever the app is running</option>
              <option value="focus">Only during focus sessions</option>
            </select>
            <button type="button" className="work-button" onClick={()=>void window.api.previewReminder("focus")}>Test alert</button>
            <button className="work-button primary" type="submit" disabled={saving}>Save alert settings</button>
          </div>
          <p>Checks the foreground window every 2 seconds. Each keyword has a 1-minute cooldown. Alerts do not block apps or save activity when tracking is off.</p>
          {feedback && <p role="status">{feedback.text}</p>}
        </div>
      </div>

      {/* Auto-Rule Project Mapping */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-50">
          <Wand2 className="w-4 h-4 text-violet-400" />
          Auto-Rule Project Mapping
        </div>
        <p className="text-xs text-slate-400">
          Automatically tag background app activity to a project when the app name or window title matches a keyword (e.g. &quot;Example&quot; &rarr; Sample project).
        </p>

        <div className="flex flex-wrap gap-2">
          <input
            value={newKeyword}
            onChange={(e) => setNewKeyword(e.target.value)}
            placeholder="Enter an app or window keyword"
            className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
          />
          <select
            value={newRuleProjectId}
            onChange={(e) => setNewRuleProjectId(Number(e.target.value))}
            className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleAddRule}
            className="flex items-center gap-1 px-3.5 py-2 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/30 text-violet-300 text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> Add Rule
          </button>
        </div>

        {rules.length > 0 && (
          <div className="space-y-1.5">
            {rules.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800 text-xs"
              >
                <div className="flex items-center gap-2">
                  <code className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300">{r.keyword}</code>
                  <span className="text-slate-500">&rarr;</span>
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: r.project_color }} />
                  <span className="font-medium text-slate-200">{r.project_name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteRule(r.id)}
                  className="p-1 rounded text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Automated End-of-Day Email Report */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-50">
            <Mail className="w-4 h-4 text-cyan-400" />
            Automated End-of-Day Email Report
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={form.email_enabled}
              onChange={(e) => setForm({ ...form, email_enabled: e.target.checked })}
              className="w-4 h-4 accent-cyan-500 rounded"
            />
            Auto-send daily report
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Recipient Email (To)</label>
            <input
              type="email"
              value={form.report_to_email}
              onChange={(e) => setForm({ ...form, report_to_email: e.target.value })}
              placeholder="you@example.com"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Auto-Send Time (24h, e.g. 21:00)</label>
            <input
              type="time"
              value={form.email_send_time}
              onChange={(e) => setForm({ ...form, email_send_time: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">SMTP Host</label>
            <input
              value={form.smtp_host}
              onChange={(e) => setForm({ ...form, smtp_host: e.target.value })}
              placeholder="smtp.gmail.com"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">SMTP Port</label>
            <input
              type="number"
              value={form.smtp_port}
              onChange={(e) => setForm({ ...form, smtp_port: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">SMTP Username / Email</label>
            <input
              value={form.smtp_user}
              onChange={(e) => setForm({ ...form, smtp_user: e.target.value })}
              placeholder="you@example.com"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">SMTP Password / App Password</label>
            <input
              type="password"
              value={form.smtp_pass}
              onChange={(e) => setForm({ ...form, smtp_pass: e.target.value })}
              placeholder="16-char Gmail App Password"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-800">
          <p className="text-[11px] text-slate-400">
            Last auto-report sent: <strong className="text-slate-200">{form.last_report_sent_date || "Never"}</strong>
          </p>
          <button
            type="button"
            onClick={handleTestEmail}
            disabled={sending}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Send Today's Report Now
          </button>
        </div>
      </div>
    </form>
  );
}
