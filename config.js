/* Public connection settings for cloud sync (see SETUP.md).
   The anon key is meant to be public: your data is protected by your login + the database's row-level security.
   Leave empty to enter the values in the app's Settings instead. */
window.APP_CONFIG = {
  supabaseUrl: 'https://xtegmcwvvvxvzihojbbi.supabase.co',      // e.g. 'https://abcdefgh.supabase.co'
  supabaseAnonKey: 'sb_publishable_kUrJzhSvUI6fYPC6yUDShg_dgiCBETe',  // Project Settings → API → anon public key
};
window.APP_VERSION = '1.0.10';
