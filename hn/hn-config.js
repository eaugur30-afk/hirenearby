/* hn-config.js  (the ONLY file you normally edit)
   Every setting for the lawn page and the Helper is here. Change a value, save, commit and push, done.
   Nothing here is secret: this file is public on the website. Never put a password or key in it. */
window.HN_CONFIG = {
  brand: 'HireNearby',

  /* PHONE for the Call and Text buttons on the new pages (lawn page and Helper).
     Use the SAME number the main site already shows (LAWN_QUOTE_SETTINGS.contactPhoneDisplay in index.html), for example '(816) 555-0123'.
     Leave it '' (empty) to hide the Call and Text buttons everywhere on the new pages. */
  phone: '816-812-5087',

  hours: 'Weekdays 4:30 to 8:30 PM, weekends 8 AM to 8 PM',   /* same as the hours on the main site */
  area: 'Briarcliff, Kansas City, MO',

  /* Prices: price per visit = minutes of work x hourlyRate / 60, plus overheadPerVisit. Same rate the main site uses. */
  hourlyRate: 25,
  mowSqftPerHour: 5500,            /* square feet of lawn mowed per hour (the main site uses 4,000 to 7,000) */
  blowMinutes: { min: 10, max: 15, smallSqft: 500, bigSqft: 2500 },      /* blowing the driveway and walks */
  whipMinutes: { min: 10, max: 20, smallSqft: 3000, bigSqft: 15000 },    /* weed whipping, Premium only */
  weeksPerMonth: 4.33,             /* same number the main site uses (LAWN_QUOTE_SETTINGS.weeksPerMonth) */
  overheadPerVisit: 5,             /* gas and equipment, added to every visit. Same as the main site (gasPerVisit 2 + toolsPerVisit 3). Use 0 to turn it off. */

  /* Optional smarter AI for the Helper (see worker/README.txt). Leave '' to use the free built-in Helper.
     BEFORE you turn this on, update privacy.html ("The Helper chat"): what people type would then leave their browser. */
  assistantEndpoint: '',

  /* false = the Helper saves only (a) which house someone picked and (b) "this outline looks wrong" reports.
     true  = it ALSO saves the questions the Helper could not answer (5 per visit at most; numbers and emails are blanked out first).
     BEFORE you turn this on, update privacy.html ("The Helper chat"), because it says right now that chats are not saved. */
  logChats: false,

  /* Where the data files live, relative to the page. Change only if you move the hn folder. */
  dataBase: 'hn/data/',
  parcelsUrl: 'data/briarcliff.json'
};
