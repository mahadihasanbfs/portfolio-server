const nodemailer = require("nodemailer");
require("dotenv").config();

// Gmail SMTP login. GMAIL_APP_PASSWORD must be a Google "App password" (Google Account > Security > 2-Step Verification > App passwords), not the normal password.
const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
            user: process.env.GMAIL_USER || 'brightfuturesoft@gmail.com',
            pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''),
      },
});

const send_mail_candidate = async (req, res) => {
      try {
            if (!process.env.GMAIL_APP_PASSWORD) {
                  return res.status(500).json({ success: false, message: "Email is not configured: set GMAIL_APP_PASSWORD on the server." });
            }
            const { sender, to, subject, htmlContent, textContent } = req.body;
            const toEmails = to?.map((item) => item.email) || [];
            const mailOptions = {
                  from: `"${"Bright Future Soft HR"}" <${"hr@brightfuturesoft.com"}>`,
                  to: toEmails,
                  subject,
                  text: textContent,
                  html: htmlContent,
            };

            // 4️⃣ Send the mail
            const info = await transporter.sendMail(mailOptions);
            console.log("✅ Email sent successfully:", info.messageId);

            res.json({
                  success: true,
                  message: "Email sent successfully",
                  messageId: info.messageId,
            });
      } catch (error) {
            console.error("❌ Error sending email:", error);
            res.status(500).json({
                  success: false,
                  message: "Failed to send email",
                  error: error.message,
            });
      }
};

module.exports = { send_mail_candidate };
