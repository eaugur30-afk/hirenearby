# HireNearby setup

This is a new site, separate from GrokShare. People can ask Ezra, Gabriel, or Owen for help in Briarcliff (Kansas City, Missouri). They pay in cash or Venmo in person. The site does not take cards.

The files to upload are in `github-upload/` (or unzip `hirenearby-site.zip`): `index.html`, the `photos` folder, and the `data` folder (the map file `data/briarcliff.json`). Also paste `firestore.rules` into Firebase — this copy has new rules for times and pay, so paste it even if you pasted an older copy before.

## Checklist

Do these in order:

1. Your boss email (`eaugur30@ncblazers.org`) is already in the website and in the rules. Nothing to do.
2. Paste the Firebase rules from `firestore.rules` into Firebase. This is a new paste: it adds time slots and pay-by-the-hour fields. GrokShare’s `users` block stays in place.
3. Upload the site to a new GitHub repo (or replace `index.html` if the repo already exists) and turn on GitHub Pages.
4. Create your boss account yourself on the live site with `eaugur30@ncblazers.org`. Nobody made it for you, and no password was set.
5. Make a second, regular account and send a test request: pick a time slot, and try both “By the job” and “By the hour.”
6. Sign back in as the boss and check Upcoming jobs, the request details, and Work hours.

## 1. Your email is already in the website

In `site/index.html`, the `CONFIG` box at the top of the script already has `adminEmails: ['eaugur30@ncblazers.org']`. `emailjs.toEmail` is set to the same email for later. You do not need to change anything.

If you ever change the boss email, change it in `adminEmails` and in `isAdmin()` in the rules. Use lowercase.

Do not change the Firebase block unless you make a new Firebase project.

## 2. Edit the work area or the helpers (optional)

The shared work area is already set to Briarcliff in Kansas City, Missouri (Northland, zip 64116), near The Village at Briarcliff and Briarcliff Parkway. The starting travel distance is 5 miles.

To move it, find `serviceArea` in the CONFIG box:

- In Google Maps, right-click the new spot.
- Click the numbers to copy them.
- Paste them as `lat` and `lng`.
- Change `radiusMiles` if you want a bigger or smaller area.

Ezra Augur, Gabriel, and Owen all use this shared area unless you add `serviceCenter` and `serviceRadiusMiles` on one person.

The Venmo name is already set to `@Angela-Augur` for everyone (`defaultVenmo`). To change it, edit that one line. A person can have their own Venmo if you fill in their `venmo` line.

Each helper’s hourly rate starts at `$25` (`defaultHourlyRate`, or `hourlyRate` on that person). The total is that rate times the hours, times how many helpers the customer picked. The usual weekly hours are weekdays 3–7 PM and weekends 9 AM–6 PM, Kansas City time (`defaultAvailability`). You can also change those hours later from the boss dashboard under **Work hours** — that save lives in Firebase, so you do not have to edit the file again.

To change a helper: edit their `name`, `bio`, `skills`, `hourlyRate`, or `photo`. For a real photo, add a file like `photos/ezra.jpg` and set `photo: 'photos/ezra.jpg'`.

The site does not use set per-job prices. After a customer taps their house, it measures the lot and the yard, lets them pick front / back / sides (or draw an area), and estimates hours and a price at $25 an hour per helper. You can still type a final price on the request. To change how fast a job type is estimated, edit `sqftPerHourMin` and `sqftPerHourMax` on that job in `jobTypes`.

Helpers do not have home points in CONFIG, so the site says **Serves your area** instead of a made-up distance from the neighborhood center. To show a real “X miles away,” add `home: { lat, lng }` for that person. Do not set `home` to the shared `serviceArea` center.

## 3. Paste the Firebase rules

This site uses the same Firebase project as GrokShare (`grokemail-33187`). That is the easy path. HireNearby saves in `hire_users` and `hire_requests`. Open times are in `hire_settings/availability` (the boss writes this; everyone can read it). Taken times are in `hire_busy_slots` (worker and start/end only, no names or addresses). GrokShare still uses `users`. They do not overwrite each other.

If you already made a GrokShare password with an email, that same email and password will work here. It is the same sign-in list.

The website can hide the boss dashboard, but only these rules actually protect the data. You must paste them.

1. Open [https://console.firebase.google.com](https://console.firebase.google.com) and open the `grokemail` project.
2. Open **Build** → **Firestore Database** → **Rules**.
3. Replace everything with the contents of `firestore.rules` (the same as the block below). It already has `eaugur30@ncblazers.org` as the boss, and it keeps the GrokShare `users/{uid}` block.
4. Click **Publish**. Wait about a minute.

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function signedIn() {
      return request.auth != null;
    }

    function isYou(uid) {
      return signedIn() && request.auth.uid == uid;
    }

    // Put the same boss email(s) as in the website CONFIG, in lowercase.
    function isAdmin() {
      return signedIn() && request.auth.token.email in [
        'eaugur30@ncblazers.org'
      ];
    }

    // GrokShare saves (do not change this block)
    match /users/{uid} {
      allow read, write: if isYou(uid);
    }

    // HireNearby profiles
    match /hire_users/{uid} {
      allow read: if isYou(uid) || isAdmin();

      allow create: if isYou(uid)
        && request.resource.data.email == request.auth.token.email
        && (
          request.resource.data.role == 'customer'
          || (isAdmin() && request.resource.data.role == 'admin')
        );

      allow update: if isAdmin()
        || (
          isYou(uid)
          && request.resource.data.role == resource.data.role
          && request.resource.data.email == resource.data.email
        );

      allow delete: if false;
    }

    // HireNearby job requests
    match /hire_requests/{id} {
      allow read: if isAdmin()
        || (signedIn() && resource.data.customerId == request.auth.uid);

      allow create: if signedIn()
        && request.resource.data.customerId == request.auth.uid
        && request.resource.data.customerEmail == request.auth.token.email
        && request.resource.data.status == 'new'
        && request.resource.data.payType in ['job', 'hour']
        && request.resource.data.price is number
        && request.resource.data.price >= 1
        && request.resource.data.price <= 5000
        && request.resource.data.tip is number
        && request.resource.data.tip >= 0
        && request.resource.data.tip <= 2000
        && request.resource.data.rate is number
        && request.resource.data.rate >= 0
        && request.resource.data.rate <= 500
        && request.resource.data.hours is number
        && request.resource.data.hours >= 0
        && request.resource.data.hours <= 24
        && request.resource.data.startMs is number
        && request.resource.data.endMs is number
        && request.resource.data.endMs > request.resource.data.startMs
        && request.resource.data.workerId is string
        && request.resource.data.workerId.size() > 0
        && request.resource.data.workerId.size() < 40
        && request.resource.data.workerIds is list
        && request.resource.data.workerIds.size() > 0
        && request.resource.data.workerIds.size() <= 12
        && request.resource.data.workerIds.hasAll([request.resource.data.workerId])
        && request.resource.data.helperCount is number
        && request.resource.data.helperCount >= 1
        && request.resource.data.helperCount <= 12;

      allow update: if isAdmin()
        || (
          signedIn()
          && resource.data.customerId == request.auth.uid
          && resource.data.status == 'new'
          && request.resource.data.status == 'canceled'
          && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'updatedAt'])
        );

      allow delete: if isAdmin();
    }

    // Public busy times: worker and start/end only. No names, addresses, or pay.
    // Create must be in the same write as the matching new request (see SETUP.md).
    // Document id should be workerId + '_' + startMs so two people cannot book the same start.
    match /hire_busy_slots/{id} {
      function slotPath(rid) {
        return /databases/$(database)/documents/hire_requests/$(rid);
      }

      function slotFieldsOk(d) {
        return d.keys().hasOnly(['workerId', 'startMs', 'endMs', 'requestId', 'customerId'])
          && d.workerId is string && d.workerId.size() > 0 && d.workerId.size() < 40
          && d.startMs is number
          && d.endMs is number
          && d.endMs > d.startMs
          && d.requestId is string && d.requestId.size() > 0 && d.requestId.size() < 80
          && d.customerId == request.auth.uid;
      }

      function matchesOwnNewRequest(d) {
        return existsAfter(slotPath(d.requestId))
          && getAfter(slotPath(d.requestId)).data.customerId == request.auth.uid
          && (
            getAfter(slotPath(d.requestId)).data.workerId == d.workerId
            || (
              getAfter(slotPath(d.requestId)).data.workerIds is list
              && getAfter(slotPath(d.requestId)).data.workerIds.hasAny([d.workerId])
            )
          )
          && getAfter(slotPath(d.requestId)).data.startMs == d.startMs
          && getAfter(slotPath(d.requestId)).data.endMs == d.endMs
          && getAfter(slotPath(d.requestId)).data.status == 'new';
      }

      allow read: if true;

      allow create: if signedIn()
        && slotFieldsOk(request.resource.data)
        && matchesOwnNewRequest(request.resource.data);

      allow update: if false;

      allow delete: if isAdmin()
        || (
          signedIn()
          && resource.data.customerId == request.auth.uid
          && existsAfter(slotPath(resource.data.requestId))
          && getAfter(slotPath(resource.data.requestId)).data.status in ['canceled', 'done', 'paid']
        );
    }

    // Weekly hours the boss edits. Everyone can read. Only the boss can write this one doc.
    match /hire_settings/{id} {
      allow read: if true;
      allow create, update, delete: if isAdmin() && id == 'availability';
    }
  }
}
```

If you change your boss email later, change it in both the CONFIG and these rules.

## 4. Upload to a new GitHub repo

Sign-in will not work from a file you just double-click (`file://`). You need the hosted website or localhost.

1. Go to GitHub and click **New repository**.
2. Name it something like `hirenearby`. Leave it public if you want a free GitHub Pages site.
3. Click **Create repository**.
4. Click **Add file** → **Upload files**.
5. Upload `index.html`, the whole `photos` folder, and the whole `data` folder. The folders must stay as folders: `photos/ezra.svg` and `data/briarcliff.json`. Easiest path: open the `github-upload` folder, or unzip `hirenearby-site.zip`, then drag `index.html`, `photos`, and `data` into the upload box at once. GitHub keeps the folders. You do not need to upload `SETUP.md` or `firestore.rules` to the website (the rules go into Firebase, not GitHub).
6. Click **Commit changes**.
7. Open **Settings** → **Pages**.
8. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
9. Set the branch to `main` (or `master`) and the folder to `/ (root)`. Click **Save**.
10. Wait a minute. Your site will be at `https://YOUR-GITHUB-NAME.github.io/hirenearby/`.

Firebase already allows `eaugur30-afk.github.io` and `localhost`. If you use that GitHub account, a new repo there will work. If you use a different website name, add it in Firebase under **Authentication** → **Settings** → **Authorized domains**.

## 5. First login

1. Open the live site (not a saved file).
2. Click **Sign in** → **Create account**.
3. Use `eaugur30@ncblazers.org` and a password you choose, of at least 6 characters.
4. You should land on the boss dashboard.

To send a test request, sign out and create a second account with a different email. Pick a job, set a place in or near zip 64116, choose a helper, pick an open time slot, choose **By the job** or **By the hour**, add a tip, pick Cash or Venmo, and send it. Sign back in as the boss. The request should appear under **Upcoming jobs** and in the request list.

Venmo payments go to **@Angela-Augur**. The site only shows that name. It does not send money.

## 6. Times, pay, and what the charts count

Customers pick a day on a month calendar (with arrows to move month to month, up to about six months ahead). Open days show a mark; full days are labeled. Then they pick a time that is free for every helper they selected. Past times and times already taken (a request that is still **New** or **Accepted**) are hidden. If the job is estimated at two hours, or the customer pays by the hour for two hours, the site holds two hours in a row for each chosen helper.

Taken times are stored as a small public record (`hire_busy_slots`) with only the helper and the start and end. One record is written per helper, in the same save as the request, so a second person cannot book the same start time for that helper. No customer name, address, or pay is in that record. When a request is canceled, done, or paid, those openings are freed.

Pay can be **By the job** (a flat price, starting from the yard estimate) or **By the hour** ($25 × hours × number of helpers). The total always shows the job amount plus the tip. The request stores `payType`, `rate`, `hours`, `price`, `tip`, `workerIds`, `helperCount`, and the yard estimate. The boss can still set the final price.

On the dashboard you can:

- See times on every request, sort by soonest job, and filter by today or the next 7 days.
- Open **Upcoming jobs** for a day-by-day list of new and accepted work.
- Open **Work hours** to edit each helper’s weekly openings. That save is stored in Firebase (`hire_settings/availability`).
- When you mark a job **Done** or **Paid**, fix the final hours and the final price. Charts use that final amount.

The dashboard charts and money totals only count jobs you mark **Done** or **Paid**. New, accepted, and canceled jobs are not in the totals yet. That is on purpose, so unpaid new work does not look like money already earned.

If a request has more than one job type, the money is split evenly across those types on the “By type of job” chart.

## 7. Optional: email yourself when a request arrives

The site can use your existing EmailJS service (`service_spoyviu`).

1. In EmailJS, make a new template. You can use these names in the template: `brand_name`, `booking_id`, `customer_name`, `customer_email`, `customer_phone`, `worker_name`, `job_types`, `job_note`, `job_when`, `location`, `price`, `tip`, `total`, `pay_method`, `pay_type`.
2. Put the template id in `emailjs.templateId`.
3. Put your email in `emailjs.toEmail`.
4. Set `emailjs.enabled` to `true`.
5. Upload `index.html` again.

Until you do that, new requests still show up on the dashboard. You just will not get an email.

## 8. The map

The map is styled to look like a clean real-estate map: light gray lots with property lines, gray house shapes, mint-green parks and woods, white and soft blue-gray roads with street names, and house numbers when you zoom in close. All of Briarcliff is outlined.

- Customers tap their house. The lot lights up, and the address fills in. Each house gets **Open in Google Maps** and **View on Zillow** buttons. They are plain links; nothing is copied from Google or Zillow.
- After a house is picked, the map can switch to satellite (Esri World Imagery, with credit on the map). The customer picks front, back, or side yards, or draws an area, and sees a square-foot and price estimate.
- If a lot has no house number in the county data (mostly The Palisades), the site asks the customer to type their street address.
- Zip 64116 and 64150 zoom the Briarcliff map instead of dropping a pin at the zip’s center (that center sits outside the neighborhood). Other zip searches, address search, and **Use my location** still work.
- The boss dashboard shows the same street map, with a colored dot for each job.

What it uses (all free, no keys):

| Part | Source | License |
|---|---|---|
| Map library | MapLibre GL JS 5.6 (unpkg) | BSD-3 |
| Background map, roads, names | OpenFreeMap vector tiles (OpenMapTiles schema) | Free, commercial use OK. Credit "OpenFreeMap © OpenMapTiles, Data © OpenStreetMap" is shown on the map. |
| House shapes | OpenStreetMap buildings (Overpass) | ODbL, with credit shown on the map |
| Kansas City lots and addresses | City of Kansas City, MO Parcel Viewer (public GIS) | Public open data |
| Zip codes and missing addresses | Clay County, MO parcel service (public GIS) | Public; no license text published |
| The Palisades lots | Platte County GIS parcels (public, last edited 2022) | Public; "Platte County GIS" credit |
| Briarcliff outline | KCMO Census Neighborhoods: Briarcliff West, Briarcliff And Claymont, River View, plus the OpenStreetMap "The Palisades" area (Riverside, MO 64150) | Public / ODbL |
| Address lookups | OpenStreetMap Nominatim (only when a lot has no address) | ODbL |
| Satellite photos | Esri World Imagery raster tiles (shown in the browser, not copied or stored) | Credit on the map: “Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community.” Not Google or Zillow tiles. |

No owner names are stored.

Everything for Briarcliff is saved in one file, `data/briarcliff.json` (about 1.5 MB, about 250 KB as GitHub Pages sends it). It has 1,987 lots, 1,799 house shapes, and the outlines. That is why the map works on GitHub Pages without keys.

To rebuild the map file later (only for a developer): the scripts are in `data-build/`. Run `get_kc.py` and `get_parcels.py` to download fresh lots, fetch buildings, then run `build.py`. It writes `site/data/briarcliff.json`.

## Problems and limits

- If sign-in, saving a request, or saving work hours fails, paste the latest `firestore.rules` into Firebase (even if you pasted an older copy before), then try again. Open the hosted site, not a saved file.
- If you already published an older copy of the rules, paste this latest file again before you rely on multi-helper bookings. Older rules only allowed one busy-slot record per request.
- Firebase sign-in emails may still show the old public name of the Grokemail project. You can rename that in Firebase project settings, but the change would also show up on GrokShare emails.
- Bookings are saved in Firebase, so the boss can see them on any device after the rules are in place.
- A customer can cancel a request only while it is still **New**.
- This site does not take card payments. Cash or Venmo happens in person.
- Map gaps: 73 of 1,655 home lots have no house shape in OpenStreetMap yet (the lot still works). 76 Palisades lots and 81 other lots have no house number in the county data, so the customer types it. Platte County lot lines are from 2022, so the newest Palisades lots may be a little off.
- If the map file is missing (you forgot the `data` folder), the map still shows streets, but no lots or houses.
