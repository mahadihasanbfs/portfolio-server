// Pure rules for Social Handle publishing (no database or network), so they can be tested.
const PLATFORMS = ["facebook", "instagram", "threads", "linkedin", "x"];
const TEXT_LIMITS = { facebook: 63206, instagram: 2200, threads: 500, linkedin: 3000, x: 280 };
const LABELS = { facebook: "Facebook", instagram: "Instagram", threads: "Threads", linkedin: "LinkedIn", x: "X" };

// X counts every link as 23, and an emoji or a Chinese, Japanese or Korean character as 2.
const x_length = (text) => {
      let total = 0;
      for (const { segment } of new Intl.Segmenter().segment(text.replace(/https?:\/\/\S+/g, "x".repeat(23)))) {
            if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) total += 2;
            else for (const c of segment) total += /[\u0000-\u10FF\u2000-\u200D\u2010-\u201F\u2032-\u2037]/.test(c) ? 1 : 2;
      }
      return total;
};

const length_for = (platform, text) => (platform === "x" ? x_length(text) : [...text].length);

const MAX_MEDIA = 10;

// Returns an error message, or null when the post can be sent to this platform.
// `media` is a list of { type: "image" | "video", url }.
const check_post = (platform, { text, media = [] }) => {
      const videos = media.filter((m) => m.type === "video").length;
      if (platform === "instagram" && !media.length) return "Instagram needs a photo or video";
      if (!text && !media.length) return "Write something or add a photo or video";
      if (media.length > MAX_MEDIA) return `Add ${MAX_MEDIA} files at most`;
      if (["facebook", "linkedin", "x"].includes(platform) && videos && media.length > 1) return `${LABELS[platform]} takes one video on its own, or photos only`;
      if (platform === "x" && media.length > 4) return "X takes 4 photos at most";
      if (length_for(platform, text) > TEXT_LIMITS[platform]) return `${LABELS[platform]} allows ${TEXT_LIMITS[platform]} characters`;
      return null;
};

// LinkedIn treats these as markup in post text. "#" is left alone so hashtags keep working.
const linkedin_text = (text) => text.replace(/[\\|{}@[\]()<>*_~]/g, "\\$&");

// Only images we uploaded ourselves: the server downloads this URL, so any other host is refused.
const own_media = (type, url, cloudName) => {
      try {
            const u = new URL(url);
            return u.protocol === "https:" && u.hostname === "res.cloudinary.com" && u.pathname.startsWith(`/${cloudName}/${type}/upload/`);
      } catch { return false; }
};

module.exports = { PLATFORMS, TEXT_LIMITS, LABELS, length_for, check_post, linkedin_text, own_media, MAX_MEDIA };
