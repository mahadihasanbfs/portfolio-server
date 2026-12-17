const { ObjectId } = require("mongodb");
const { contact_collection } = require("../Collection/all_collection");
const { reason_label } = require("./contact_reasons");
const push = require("./push_module");

const add_contact = async (req, res, next) => {
      const body = req.body || {};
      //need to check full_name, email_or_phone, message, time_stamp, and the reason for contacting us
      const { full_name, email_or_phone, message, time_stamp, reason } = body;
      if (!full_name || !email_or_phone || !message || !time_stamp) {
            return res.status(400).send({
                  success: false,
                  message: 'Missing required fields',
                  request_time: new Date().getTime()
            });
      }
      const label = reason_label(reason);
      if (!label) {
            return res.status(400).send({
                  success: false,
                  message: 'Please choose why you are contacting us',
                  request_time: new Date().getTime()
            });
      }

      try {
            // Only known fields are stored: a visitor cannot set status or add other fields.
            const doc = {
                  full_name: String(full_name).slice(0, 120),
                  email_or_phone: String(email_or_phone).slice(0, 160),
                  message: String(message).slice(0, 20000),
                  time_stamp,
                  status: 'pending',
                  reason,
                  reason_label: label,
            };
            const result = await contact_collection.insertOne(doc);
            await push.notify_page("/dashboard/contact-management", { title: `New contact: ${doc.full_name}`, body: `${label} · ${doc.message}`, url: "/dashboard/contact-management" });

            res.send({
                  success: true,
                  message: 'Contact added successfully',
                  data: [{ ...doc, _id: result.insertedId }],
                  request_time: new Date().getTime()
            });

      } catch (error) {
            next(error);
      }
}

const get_contact = async (req, res, next) => {
      try {
            const contacts = await contact_collection.find().sort({ time_stamp: -1 }).toArray();
            res.send({
                  success: true,
                  message: 'All contacts',
                  data: contacts,
                  request_time: new Date().getTime()
            });
      } catch (error) {
            next(error);
      }
}

const delete_contact = async (req, res, next) => {
      const id = req.query.contact_id;
      try {
            await contact_collection.deleteOne({ _id: new ObjectId(id) });
            res.send({
                  success: true,
                  message: 'Contact deleted successfully',
                  request_time: new Date().getTime()
            });
      } catch (error) {
            next(error);
      }
}

const update_contact = async (req, res, next) => {
      const id = req.query.contact_id;
      // Only what the dashboard may change; anything else in the request is ignored.
      const changes = {};
      const { status, note } = req.body || {};
      if (["pending", "in_progress", "contacted", "closed", "junk"].includes(status)) changes.status = status;
      if (typeof note === "string") changes.note = note.slice(0, 2000);
      if (!Object.keys(changes).length) return res.status(400).send({ success: false, message: 'Nothing to update', request_time: new Date().getTime() });
      try {
            const result = await contact_collection.updateOne({ _id: new ObjectId(id) }, { $set: changes });
            if (result.matchedCount === 1) {
                  res.send({
                        success: true,
                        message: 'Contact updated successfully',
                        request_time: new Date().getTime()
                  });
            } else {
                  res.status(404).send({
                        success: false,
                        message: 'Contact not found',
                        request_time: new Date().getTime()
                  });
            }
      } catch (error) {
            next(error);
      }
}

module.exports = { add_contact, get_contact, delete_contact, update_contact }
