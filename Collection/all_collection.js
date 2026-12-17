const { MongoClient, ServerApiVersion } = require("mongodb");
require("dotenv").config();

if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
const uri = process.env.MONGODB_URI;





// MongoDB Connection
const client = new MongoClient(uri, {
      serverApi: ServerApiVersion.v1,
});


const images_collection = client.db("images").collection("images");
const image_collection = client.db("images").collection("image");
const user_collection = client.db("users").collection("user");
const passkey_collection = client.db("users").collection("passkeys");
const passkey_challenge_collection = client.db("users").collection("passkey_challenges");
const blogs_collection = client.db("content").collection("blogs");
const project_collection = client.db("content").collection("project");
const testimonial_collection = client.db("content").collection("project");
const job_collection = client.db("job").collection("job");
const job_application_collection = client.db("job").collection("job_application");
const meeting_collection = client.db("administrator").collection("meeting");
const task_collection = client.db("administrator").collection("task");
const member_collection = client.db("administrator").collection("member");
const issue_collection = client.db("notice").collection("issue");
const notice_collection = client.db("notice").collection("notice");
const contact_collection = client.db("contact").collection("contact");
const subscriber_collection = client.db("contact").collection("subscriber");
const client_meeting_collection = client.db("administrator").collection("client_meeting");
const appointment_settings_collection = client.db("administrator").collection("appointment_settings");
const appointment_collection = client.db("administrator").collection("appointment");
const acc_clients_collection = client.db("accounts").collection("clients");
const acc_invoices_collection = client.db("accounts").collection("invoices");
const acc_payslips_collection = client.db("accounts").collection("payslips");
const acc_salary_profiles_collection = client.db("accounts").collection("salary_profiles");
const acc_expenses_collection = client.db("accounts").collection("expenses");
const mail_settings_collection = client.db("accounts").collection("mail_settings");
const mail_sent_collection = client.db("accounts").collection("sent_mails");
const mail_scheduled_collection = client.db("accounts").collection("scheduled_mails");
const gmail_accounts_collection = client.db("accounts").collection("gmail_accounts");
const att_records_collection = client.db("attendance").collection("records");
const att_leaves_collection = client.db("attendance").collection("leaves");
const hr_settings_collection = client.db("hr").collection("settings");
const sales_leads_collection = client.db("sales").collection("leads");
const sales_visits_collection = client.db("sales").collection("visits");
const hr_roles_collection = client.db("hr").collection("roles");
const hr_bank_collection = client.db("hr").collection("bank_info");
const acc_counters_collection = client.db("accounts").collection("counters");

const social_accounts_collection = client.db("social").collection("accounts");
const social_posts_collection = client.db("social").collection("posts");
const social_settings_collection = client.db("social").collection("settings");

const push_devices_collection = client.db("hr").collection("push_devices");
const push_messages_collection = client.db("hr").collection("push_messages");

module.exports = {
      push_devices_collection,
      push_messages_collection,
      social_accounts_collection,
      social_posts_collection,
      social_settings_collection,
      hr_settings_collection,
      sales_leads_collection,
      sales_visits_collection,
      hr_roles_collection,
      hr_bank_collection,
      att_records_collection,
      att_leaves_collection,
      mail_settings_collection,
      mail_sent_collection,
      mail_scheduled_collection,
      gmail_accounts_collection,
      acc_clients_collection,
      acc_invoices_collection,
      acc_payslips_collection,
      acc_salary_profiles_collection,
      acc_expenses_collection,
      acc_counters_collection,
      meeting_collection,
      images_collection,
      user_collection, passkey_collection, passkey_challenge_collection,
      blogs_collection,
      job_collection,
      project_collection,
      job_application_collection,
      task_collection,
      member_collection,
      testimonial_collection,
      issue_collection,
      notice_collection,
      contact_collection,
      subscriber_collection,
      client_meeting_collection,
      appointment_collection,
      appointment_settings_collection,
      image_collection

}
