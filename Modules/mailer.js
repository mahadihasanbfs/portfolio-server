const nodemailer = require('nodemailer');
require('dotenv').config();
const ical = require('ical-generator').default; // Use .default for v3+ of ical-generator

// Configure transporter for Gmail
const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
            user: process.env.GMAIL_USER || 'brightfuturesoft@gmail.com',
            pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''), // set in .env; never commit a password
      },
});

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// The agenda comes from a rich editor: keep its words and line breaks only, so no typed markup reaches anyone's inbox.
const plain = (html) => String(html || "")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<\/(p|li|div|h\d)>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
      .replace(/\n{3,}/g, "\n\n").trim();

const BLUE = "#0b57d0";
const SITE = "https://www.brightfuturesoft.com";
const FONT = "font-family:Roboto,'Segoe UI',Helvetica,Arial,sans-serif;";

const invite_html = ({ title, agenda, start, end, duration, link, attendees }) => {
      const at = (opts, d = start) => d.toLocaleString("en-US", { timeZone: "Asia/Dhaka", ...opts });
      const clock = (d) => at({ hour: "numeric", minute: "2-digit" }, d);
      const day = at({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
      const names = attendees.map((u) => u.name || u.email);
      const isMeet = String(link).includes("meet.google.com");
      const label = (text) => `<p style="margin:0 0 8px;${FONT}font-size:11px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:#5f6368">${text}</p>`;

      return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f0f4f9">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(day)} at ${esc(clock(start))} (Bangladesh time)</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0f4f9"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
<tr><td style="padding:0 8px 16px">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td><img src="${SITE}/logo.png" width="36" height="36" alt="" style="display:block;border-radius:8px"></td>
    <td style="padding-left:12px;${FONT}font-size:16px;font-weight:700;color:#1f1f1f">Bright Future Soft</td>
  </tr></table>
</td></tr>
<tr><td style="background:#ffffff;border:1px solid #e1e5ea;border-radius:20px;padding:32px 28px">
  <p style="margin:0;${FONT}font-size:13px;font-weight:700;color:${BLUE}">Meeting invitation</p>
  <h1 style="margin:8px 0 24px;${FONT}font-size:26px;line-height:1.3;font-weight:600;color:#1f1f1f">${esc(title)}</h1>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0f4f9;border-radius:16px"><tr>
    <td width="72" valign="middle" style="padding:16px 0 16px 16px">
      <table role="presentation" width="64" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;text-align:center">
        <tr><td style="background:${BLUE};border-radius:12px 12px 0 0;padding:4px 0;${FONT}font-size:11px;font-weight:700;color:#ffffff;text-transform:uppercase">${esc(at({ month: "short" }))}</td></tr>
        <tr><td style="padding:6px 0 8px;${FONT}font-size:24px;font-weight:600;color:#1f1f1f">${esc(at({ day: "numeric" }))}</td></tr>
      </table>
    </td>
    <td style="padding:16px">
      <p style="margin:0;${FONT}font-size:16px;font-weight:600;color:#1f1f1f">${esc(day)}</p>
      <p style="margin:4px 0 0;${FONT}font-size:14px;color:#444746">${esc(clock(start))} – ${esc(clock(end))} · ${esc(duration)} minutes</p>
      <p style="margin:2px 0 0;${FONT}font-size:12px;color:#5f6368">Bangladesh time (GMT+6)</p>
    </td>
  </tr></table>
${link ? `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 10px"><tr><td style="background:${BLUE};border-radius:999px">
    <a href="${esc(link)}" style="display:inline-block;padding:14px 32px;${FONT}font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">${isMeet ? "Join with Google Meet" : "Join the meeting"}</a>
  </td></tr></table>
  <p style="margin:0;${FONT}font-size:13px;line-height:1.5;color:#5f6368">Or open <a href="${esc(link)}" style="color:${BLUE};word-break:break-all">${esc(link)}</a></p>` : ""}
${agenda ? `
  <div style="margin-top:28px;border-top:1px solid #e1e5ea;padding-top:20px">${label("Agenda")}<p style="margin:0;${FONT}font-size:15px;line-height:1.7;color:#1f1f1f">${esc(agenda).replace(/\n/g, "<br>")}</p></div>` : ""}
${names.length ? `
  <div style="margin-top:24px;border-top:1px solid #e1e5ea;padding-top:20px">${label(`Attendees (${names.length})`)}<p style="margin:0;${FONT}font-size:14px;line-height:1.8;color:#1f1f1f">${names.map(esc).join("<br>")}</p></div>` : ""}
</td></tr>
<tr><td style="padding:18px 8px 0;${FONT}font-size:12px;line-height:1.7;color:#5f6368">
  A calendar file is attached, so you can add this meeting to your calendar.<br>
  Questions? Write to <a href="mailto:info@brightfuturesoft.com" style="color:${BLUE}">info@brightfuturesoft.com</a><br>
  Bright Future Soft · <a href="${SITE}" style="color:#5f6368">brightfuturesoft.com</a>
</td></tr>
</table></td></tr></table></body></html>`;
};

async function sendMeetingInvite({ to, title, agenda, date, duration, link, attendees = [] }) {
      const start = new Date(date);
      const end = new Date(start.getTime() + (Number(duration) || 60) * 60000);
      const words = plain(agenda);

      const cal = ical({ name: title });
      cal.createEvent({
            start,
            end,
            summary: title,
            description: [words, link && `Join: ${link}`].filter(Boolean).join("\n\n"),
            location: link || undefined,
            organizer: { name: "Bright Future Soft", email: "brightfuturesoft@gmail.com" },
            attendees: attendees.map((u) => ({ name: u.name, email: u.email })),
      });

      const when = start.toLocaleString("en-US", { timeZone: "Asia/Dhaka", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      const text = [
            `Meeting invitation: ${title}`,
            `When: ${when} (Bangladesh time), ${duration} minutes`,
            link && `Join: ${link}`,
            words && `Agenda:\n${words}`,
            attendees.length && `Attendees: ${attendees.map((u) => u.name || u.email).join(", ")}`,
            "Bright Future Soft",
      ].filter(Boolean).join("\n\n");

      await transporter.sendMail({
            from: '"Bright Future Soft" <brightfuturesoft@gmail.com>',
            to,
            subject: `Invitation: ${title} · ${when}`,
            text,
            html: invite_html({ title, agenda: words, start, end, duration, link, attendees }),
            icalEvent: { filename: "invite.ics", method: "REQUEST", content: cal.toString() },
      });
}

module.exports = { sendMeetingInvite, transporter };
