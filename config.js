/* Public connection settings for cloud sync (see SETUP.md).
   The anon key is meant to be public: your data is protected by your login + the database's row-level security.
   Leave empty to enter the values in the app's Settings instead. */
window.APP_CONFIG = {
  supabaseUrl: '',      // e.g. 'https://abcdefgh.supabase.co'
  supabaseAnonKey: '',  // Project Settings → API → anon public key
};
window.APP_VERSION = '1.0.0';
