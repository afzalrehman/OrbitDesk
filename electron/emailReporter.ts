import nodemailer from "nodemailer";
import { type AppSettings, type LocalDatabase, todayDateString } from "./db";
import { getProjectGitStatus, type ProjectGitStatus } from "./devTools";

function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function fmtClock(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function buildDailyReportHtml(
  db: LocalDatabase,
  dateStr?: string,
  gitRepos: { project_name: string; git: ProjectGitStatus }[] = []
): { subject: string; html: string } {
  const summary = db.getDailySummary(dateStr);
  const subject = `OrbitDesk Report — ${summary.date} (${fmtDuration(summary.total_seconds)})`;

  const projectRows = summary.by_project
    .filter((p) => p.total_seconds > 0)
    .map(
      (p) => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#0f172a;">
          <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${p.project_color};margin-right:8px;"></span>
          ${p.project_name}
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;color:#334155;">${p.session_count}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;color:#0891b2;">${fmtDuration(p.total_seconds)}</td>
      </tr>`
    )
    .join("");

  const timelineRows = summary.sessions
    .slice()
    .reverse()
    .map(
      (s) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;white-space:nowrap;color:#475569;">${fmtClock(s.started_at)} – ${fmtClock(s.ended_at)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#0f172a;">${s.project_name || "Project"}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#334155;">${s.task_title || s.notes || "—"}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;color:#0f172a;">${fmtDuration(s.duration_seconds)}</td>
      </tr>`
    )
    .join("");

  const completedList = summary.completed_tasks
    .map((t) => `<li style="margin:4px 0;color:#334155;"><strong>${t.project_name}:</strong> ${t.title}</li>`)
    .join("");

  const gitCommitItems = gitRepos
    .filter((r) => r.git.valid && r.git.todayCommits.length > 0)
    .map(
      (r) => `
      <div style="margin-bottom:10px;">
        <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:4px;">
          ${r.project_name} <span style="font-weight:500;color:#0891b2;font-family:monospace;">(${r.git.branch})</span>
        </div>
        <ul style="margin:0;padding-left:18px;font-size:12px;color:#334155;">
          ${r.git.todayCommits
            .map(
              (c) =>
                `<li style="margin:3px 0;"><code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;color:#0e7490;">${c.hash}</code> ${c.message} <span style="color:#94a3b8;">(${c.relativeTime})</span></li>`
            )
            .join("")}
        </ul>
      </div>`
    )
    .join("");

  const html = `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:680px;margin:0 auto;background:#f8fafc;padding:24px;border-radius:16px;">
    <div style="background:linear-gradient(135deg,#0f172a,#0e7490);color:#fff;padding:24px;border-radius:12px;">
      <h1 style="margin:0;font-size:22px;">OrbitDesk — End of Day Report</h1>
      <p style="margin:6px 0 0;opacity:0.9;font-size:14px;">Date: ${summary.date} &nbsp;|&nbsp; Total Focused Time: <strong>${fmtDuration(summary.total_seconds)}</strong> &nbsp;|&nbsp; Sessions: <strong>${summary.sessions_count}</strong></p>
    </div>

    <div style="background:#fff;margin-top:16px;padding:18px;border-radius:12px;border:1px solid #e2e8f0;">
      <h2 style="margin:0 0 12px;font-size:16px;color:#0f172a;">Project Breakdown</h2>
      ${
        projectRows
          ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">
              <thead><tr style="background:#f1f5f9;color:#64748b;">
                <th style="text-align:left;padding:8px 12px;">Project</th>
                <th style="text-align:right;padding:8px 12px;">Sessions</th>
                <th style="text-align:right;padding:8px 12px;">Time Spent</th>
              </tr></thead>
              <tbody>${projectRows}</tbody>
            </table>`
          : `<p style="color:#64748b;font-size:13px;margin:0;">No project sessions recorded for ${summary.date}.</p>`
      }
    </div>

    <div style="background:#fff;margin-top:16px;padding:18px;border-radius:12px;border:1px solid #e2e8f0;">
      <h2 style="margin:0 0 12px;font-size:16px;color:#0f172a;">Exact Time Log (Start – End)</h2>
      ${
        timelineRows
          ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">
              <thead><tr style="background:#f1f5f9;color:#64748b;">
                <th style="text-align:left;padding:8px 12px;">Time Range</th>
                <th style="text-align:left;padding:8px 12px;">Project</th>
                <th style="text-align:left;padding:8px 12px;">Task / Notes</th>
                <th style="text-align:right;padding:8px 12px;">Duration</th>
              </tr></thead>
              <tbody>${timelineRows}</tbody>
            </table>`
          : `<p style="color:#64748b;font-size:13px;margin:0;">No work sessions logged today.</p>`
      }
    </div>

    ${
      completedList
        ? `<div style="background:#fff;margin-top:16px;padding:18px;border-radius:12px;border:1px solid #e2e8f0;">
            <h2 style="margin:0 0 8px;font-size:16px;color:#0f172a;">Tasks Completed Today (${summary.completed_tasks.length})</h2>
            <ul style="margin:0;padding-left:18px;font-size:13px;">${completedList}</ul>
          </div>`
        : ""
    }

    ${
      gitCommitItems
        ? `<div style="background:#fff;margin-top:16px;padding:18px;border-radius:12px;border:1px solid #e2e8f0;">
            <h2 style="margin:0 0 10px;font-size:16px;color:#0f172a;">Git Commits Today</h2>
            ${gitCommitItems}
          </div>`
        : ""
    }

    <p style="text-align:center;color:#94a3b8;font-size:11px;margin-top:18px;">
      Sent automatically by OrbitDesk
    </p>
  </div>`;

  return { subject, html };
}

export async function sendDailyReportEmail(db: LocalDatabase, dateStr?: string): Promise<{ ok: boolean; message: string }> {
  const settings: AppSettings = db.getSettings();
  if (!settings.smtp_host || !settings.smtp_user || !settings.smtp_pass || !settings.report_to_email) {
    return {
      ok: false,
      message: "Please configure SMTP host, username, password, and recipient email in Settings first.",
    };
  }

  const transporter = nodemailer.createTransport({
    host: settings.smtp_host,
    port: settings.smtp_port,
    secure: settings.smtp_secure,
    auth: {
      user: settings.smtp_user,
      pass: settings.smtp_pass,
    },
  });

  const targetDate = dateStr || todayDateString();
  const linkedProjects = db.listProjects().filter((p) => p.repo_path);
  const gitRepos = await Promise.all(
    linkedProjects.map(async (p) => ({
      project_name: p.name,
      git: await getProjectGitStatus(p.repo_path),
    }))
  );
  const { subject, html } = buildDailyReportHtml(db, targetDate, gitRepos);

  await transporter.sendMail({
    from: `"OrbitDesk" <${settings.smtp_user}>`,
    to: settings.report_to_email,
    subject,
    html,
  });

  db.saveSettings({ last_report_sent_date: targetDate });
  return { ok: true, message: `Daily report for ${targetDate} sent to ${settings.report_to_email}` };
}
