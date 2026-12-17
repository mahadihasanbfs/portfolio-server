const { ObjectId } = require("mongodb");
const { meeting_collection, user_collection } = require("../Collection/all_collection");
const push = require("./push_module");
const { sendMeetingInvite } = require("./mailer");
const google = require("./appointment_google");

// The form sends office time ("2026-12-18T10:00"); the server may run in another zone.
const office_time = (date) => new Date(/(Z|[+-]\d\d:\d\d)$/.test(date) ? date : `${date}+06:00`);

const alert_attendees = async (attendees, meeting) => {
      const users = await user_collection.find({ email: { $in: attendees.map((a) => a.email) }, active: { $ne: false } }, { projection: { _id: 1 } }).toArray();
      const when = office_time(String(meeting.date)).toLocaleString("en-US", { timeZone: "Asia/Dhaka", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      await push.notify(users.map((u) => String(u._id)), { title: `New meeting: ${meeting.title}`, body: `${when} · ${meeting.duration} min`, url: "/dashboard/meeting_management" });
};

const add_meeting = async (req, res, next) => {
      const body = req.body;
      body.timestamp = new Date().getTime();

      try {
            // Ensure attendees is always set
            const attendees = Array.isArray(body.selectedUsers) ? body.selectedUsers.filter(u => u?.email) : [];

            const { createMeet } = body;
            delete body.createMeet;
            if (createMeet) {
                  const start = office_time(String(body.date || ""));
                  if (!body.title || Number.isNaN(start.getTime())) return res.status(400).send({ success: false, message: "Add a title, date and time", request_time: Date.now() });
                  const meet = await google.create_meet({
                        id: new ObjectId().toString(),
                        title: String(body.title),
                        description: String(body.agenda || "").replace(/<[^>]+>/g, " ").trim(),
                        start,
                        end: new Date(start.getTime() + (Number(body.duration) || 60) * 60000),
                        attendees,
                  });
                  if (!meet?.meetLink) return res.status(409).send({ success: false, message: "Google account is not connected. Connect it under Client Meeting > Google Calendar, or use your own link.", request_time: Date.now() });
                  body.link = meet.meetLink;
                  body.googleEventId = meet.eventId;
            }

            const result = await meeting_collection.insertOne(body);

            // Tell everyone selected: one push notification, plus an email each.
            // The meeting is saved by now, so one failed email must not report the whole save as failed.
            const outcome = await Promise.allSettled([
                  alert_attendees(attendees, body),
                  ...attendees.map((user) => sendMeetingInvite({
                        to: user.email,
                        title: body.title,
                        agenda: body.agenda,
                        date: office_time(String(body.date)),
                        duration: body.duration,
                        link: body.link,
                        attendees, // send all attendees for calendar
                  })),
            ]);
            for (const o of outcome) if (o.status === "rejected") console.error("Meeting alert failed:", o.reason?.message);

            res.send({
                  success: true,
                  message: 'Meeting added successfully',
                  data: { _id: result.insertedId, link: body.link },
                  request_time: new Date().getTime()
            });

      } catch (error) {
            next(error);
      }
};

const edit_meeting = async (req, res, next) => {
      const id = req.query.meeting_id;
      const body = req.body;
      try {
            const result = await meeting_collection.updateOne({ _id: new ObjectId(id) }, { $set: { ...body } });
            if (result.modifiedCount === 1) {
                  res.send({
                        success: true,
                        message: 'Meeting updated successfully',
                        request_time: new Date().getTime()
                  });
            } else {
                  res.status(404).send({
                        success: false,
                        message: 'Meeting not found',
                        request_time: new Date().getTime()
                  });
            }
      } catch (error) {
            next(error);
      }
}

const delete_meeting = async (req, res, next) => {
      const id = req.query.meeting_id;
      try {
            const meeting = await meeting_collection.findOne({ _id: new ObjectId(id) });
            // Best effort: a Google hiccup must not keep the meeting on the list.
            if (meeting?.googleEventId) await google.delete_event(meeting.googleEventId).catch(e => console.error("Meet event not removed:", e.message));
            const result = await meeting_collection.deleteOne({ _id: new ObjectId(id) });

            res.send({
                  success: true,
                  message: 'Meeting deleted successfully',
                  request_time: new Date().getTime()
            });

      } catch (error) {
            next(error);
      }
}

const update_meeting = async (req, res, next) => {
      const id = req.query.meeting_id;
      const body = req.body;
      try {
            const result = await meeting_collection.updateOne({ _id: new ObjectId(id) }, { $set: { ...body } });
            if (result.modifiedCount === 1) {
                  res.send({
                        success: true,
                        message: 'meeting updated successfully',
                        request_time: new Date().getTime()
                  });
            } else {
                  res.status(404).send({
                        success: false,
                        message: 'meeting not found',
                        request_time: new Date().getTime()
                  });
            }
      } catch (error) {
            next(error);
      }
}

const get_meetings = async (req, res, next) => {
      try {
            const email = req.query.email;

            if (!email) {
                  return res.status(400).send({
                        success: false,
                        message: 'Email is required',
                        request_time: new Date().getTime(),
                        data: [],
                  });
            }

            // Query inside selectedUsers array
            const result = await meeting_collection
                  .find({ 'selectedUsers.email': email })
                  .toArray();

            const allMeetings = await meeting_collection.find({}).toArray();

            let meeting_data = [];

            if (email === 'ceo@brightfuturesoft.com') {
                  meeting_data = allMeetings;
            } else {
                  meeting_data = result;
            }

            res.send({
                  success: true,
                  message: result.length ? 'Meetings fetched successfully' : 'No meetings found',
                  request_time: new Date().getTime(),
                  data: meeting_data,
            });

      } catch (error) {
            next(error);
      }
};




module.exports = {
      add_meeting,
      edit_meeting,
      delete_meeting,
      update_meeting,
      get_meetings
}
