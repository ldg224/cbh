// Public settings. The publishable key is safe to share; access is enforced by row level security.
window.CBH_CONFIG = {
  supabaseUrl: "https://ycrwcwfknqikezynzgyv.supabase.co",
  supabaseKey: "sb_publishable_DckvrwNf5t38g-04vOr4DQ__gytvaQP",
  // The Maple Hospital custom server code shown on the public front page until the live code (settings.join_code)
  // arrives, and whenever it can't be loaded. Change the live code on the website: Settings.
  publicJoinCode: "276b-87ef",
  // The permanent Discord invite (front page and patient pages).
  discordInvite: "https://discord.gg/xxqTP4shRA",
  // Online check-in and the patient pages follow the DATABASE launch switch (chart_public_status hospital.launched),
  // so an owner's Launch turns them on with no release. This is only an emergency kill: false forces "Launching soon".
  patientCheckinLive: true,
  // Phone notifications: the public half of the key (the private half is the push-send function's secret).
  pushKey: "BJjK0LXXy_SiUTq3ULzXLljfMNv-yVoAAFswnPhHRBA4cLJAQHcpa1Joi39fRxEZHcvLX3b2kYhBeFLTui3e11Y",
};
