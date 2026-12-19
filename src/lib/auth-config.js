// إعدادات تسجيل الدخول عبر Google وإشعارات المستخدمين.
// القيم الحقيقية تُحقن وقت البناء من أسرار GitHub (انظر scripts/write-auth-config.js)
// أو عبر متغيرات البيئة HERO_GOOGLE_CLIENT_ID / HERO_GOOGLE_CLIENT_SECRET / HERO_AUTH_WEBHOOK / HERO_AUTH_KEY.
// عند ترك googleClientId فارغاً يبقى التطبيق يعمل بدون بوابة تسجيل دخول (حتى لا يُقفل على أحد).
module.exports = {
  adminEmail: 'amarhore.1991@gmail.com',
  googleClientId: '',
  googleClientSecret: '',
  webhookUrl: '',
  webhookKey: '',
};
