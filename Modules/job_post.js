const { ObjectId } = require("mongodb");

const { job_application_collection, job_collection } = require("../Collection/all_collection");

const JOB_FIELDS = ["job_position", "job_type", "workplace", "vacancy", "description", "dateline"];
const clean_job = (body = {}) =>
      Object.fromEntries(JOB_FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, String(body[k]).slice(0, k === "description" ? 50000 : 300)]));
const not_found = (res) => res.status(404).send({ success: false, message: 'job_post not found', request_time: new Date().getTime() });

const add_job_post = async (req, res, next) => {
      try {
            const job = clean_job(req.body);
            if (!job.job_position?.trim()) return res.status(400).send({ success: false, message: 'Job position is required', request_time: new Date().getTime() });
            const result = await job_application_collection.insertOne({ ...job, timestamp: new Date().getTime() });
            res.send({ success: true, message: 'Job post added successfully', data: { _id: result.insertedId, ...job }, request_time: new Date().getTime() });
      } catch (error) {
            next(error);
      }
}

const all_job_post = async (req, res, next) => {
      try {
            const job_posts = await job_application_collection.find().sort({ timestamp: -1 }).toArray();


            const job_posts_with_counts = await Promise.all(job_posts.map(async (job) => {

                  const application_count = await job_collection.countDocuments({
                        job_post_id: `${job._id}`
                  });
                  return {
                        ...job,
                        application_count: application_count
                  };
            }));

            res.send({
                  success: true,
                  message: 'All job posts with application counts',
                  data: job_posts_with_counts,
                  request_time: new Date().getTime()
            });
      } catch (error) {
            next(error);
      }
};

const delete_job_post = async (req, res, next) => {
      const id = req.query.job_post_id;
      try {
            if (!ObjectId.isValid(id)) return not_found(res);
            const r = await job_application_collection.deleteOne({ _id: new ObjectId(id) });
            if (!r.deletedCount) return not_found(res);
            res.send({ success: true, message: 'job_post deleted successfully', request_time: new Date().getTime() });
      } catch (error) {
            next(error);
      }
}

const update_job_post = async (req, res, next) => {
      const id = req.query.job_post_id;
      try {
            if (!ObjectId.isValid(id)) return not_found(res);
            const set = clean_job(req.body);
            if (!Object.keys(set).length) return res.status(400).send({ success: false, message: 'Nothing to update', request_time: new Date().getTime() });
            if ("job_position" in set && !set.job_position.trim()) return res.status(400).send({ success: false, message: 'Job position is required', request_time: new Date().getTime() });
            // matchedCount, not modifiedCount: saving without changes is still a success.
            const result = await job_application_collection.updateOne({ _id: new ObjectId(id) }, { $set: { ...set, updatedAt: new Date().getTime() } });
            if (!result.matchedCount) return not_found(res);
            res.send({ success: true, message: 'job_post updated successfully.', request_time: new Date().getTime() });
      } catch (error) {
            next(error);
      }
}

const get_job_post_by_id = async (req, res, next) => {
      const id = req.query.job_post_id;
      try {
            // A malformed id is "not found", not a server error.
            if (!ObjectId.isValid(id)) {
                  return res.status(404).send({ success: false, message: 'job_post not found', request_time: new Date().getTime() });
            }
            const job_post = await job_application_collection.findOne({ _id: new ObjectId(id) });
            if (job_post) {
                  res.send({
                        success: true,
                        message: 'job_post found successfully',
                        data: job_post,
                        request_time: new Date().getTime()
                  });
            } else {
                  res.status(404).send({
                        success: false,
                        message: 'job_post not found',
                        request_time: new Date().getTime()
                  });
            }
      } catch (error) {
            next(error);
      }
}



module.exports = { add_job_post, all_job_post, delete_job_post, update_job_post, get_job_post_by_id };
