/* Deployment-time frontend config.
   Default (single Render service): leave API_BASE empty so the browser calls the same origin.
   Split deployment (Vercel frontend + Render API): set it to your Render URL, e.g. "https://<your-service>.onrender.com"
   and set CORS_ORIGINS on the API to your Vercel URL. (Alternatively use the rewrites in vercel.json and leave this empty.) */
window.SKYCAST_API_BASE = "";
