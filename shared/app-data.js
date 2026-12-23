/**
 * Bridge between the app UI (js/app.js) and the user's real account data.
 * Reads and writes the same workout log, PR log and profile the backend already
 * syncs. The UI works in pounds; sessions carry a `unit` so older logs that were
 * saved in kilograms are converted on the way in.
 */
(function () {
  'use strict';

  var LB_PER_KG = 2.20462;

  // Common names used by earlier versions of the logger -> the app's exercise library.
  var ALIASES = {
    'bench press': 'Barbell Bench Press', 'bench': 'Barbell Bench Press', 'flat bench press': 'Barbell Bench Press',
    'incline bench press': 'Incline Barbell Bench Press', 'squat': 'Back Squat', 'barbell squat': 'Back Squat', 'barbell back squat': 'Back Squat',
    'conventional deadlift': 'Deadlift', 'barbell deadlift': 'Deadlift', 'rdl': 'Romanian Deadlift', 'ohp': 'Overhead Press',
    'shoulder press': 'Overhead Press', 'military press': 'Overhead Press', 'barbell overhead press': 'Overhead Press',
    'triceps pushdown': 'Tricep Pushdown', 'bicep curl': 'Dumbbell Curl', 'biceps curl': 'Dumbbell Curl', 'bent over row': 'Barbell Row',
    'bent over barbell row': 'Barbell Row', 'pull ups': 'Pull-Up', 'pullup': 'Pull-Up', 'pullups': 'Pull-Up', 'chin ups': 'Chin-Up', 'chinup': 'Chin-Up',
    'push ups': 'Push-Up', 'pushup': 'Push-Up', 'pushups': 'Push-Up', 'dips': 'Dip', 'lunges': 'Walking Lunge', 'lunge': 'Walking Lunge',
    'lateral raises': 'Lateral Raise', 'calf raises': 'Calf Raise', 'standing calf raise': 'Calf Raise', 'face pulls': 'Face Pull',
    'seated cable row': 'Seated Row', 'cable row': 'Seated Row', 'hamstring curl': 'Leg Curl', 'seated leg curl': 'Leg Curl'
  };

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function user() {
    return (window.getCurrentUser && window.getCurrentUser()) || {};
  }

  function canonical(name, library) {
    var key = norm(name);
    var hit = Object.keys(library).find(function (n) { return norm(n) === key; });
    return hit || ALIASES[key] || String(name || '').trim();
  }

  function day(row) {
    var m = /^\d{4}-\d{2}-\d{2}/.exec(String((row && row.date) || ''));
    if (m) return m[0];
    var t = row && row.createdAt ? new Date(row.createdAt) : null;
    if (!t || isNaN(t)) return null;
    return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  }

  function unitFactor(unit, fallback) {
    return /kg|metric/i.test(unit || fallback) ? LB_PER_KG : 1;
  }

  var library = {};
  var legacyUnit = 'lb';

  window.AppData = {
    /** legacy = unit used by sessions that were saved without one. */
    configure: function (opts) {
      library = opts.library;
      legacyUnit = opts.legacyUnit || 'lb';
    },

    userKey: function () {
      return user().id != null ? 'strongman.v1.u' + user().id : 'strongman.v1';
    },

    accountUnit: function () {
      return window.Units ? window.Units.weightLabel() : 'lb';
    },

    /** Logged sessions, newest first: { date, day, exercises: { name: [[lb, reps], ...] } } */
    history: function (dayTypeFor) {
      var rows = window.WorkoutLog ? window.WorkoutLog.getSessions() || [] : [];
      return rows.map(function (s) {
        var date = day(s);
        if (!date) return null;
        var f = unitFactor(s.unit, legacyUnit);
        var exercises = {};
        var list = (s.exercises || []).slice();
        (s.blocks || []).forEach(function (b) { list = list.concat((b && b.exercises) || []); });
        list.forEach(function (ex) {
          if (!ex || !ex.name) return;
          var sets = window.StrengthStats.exerciseSets(ex);
          // "3 sets of 8 at 185" with no per-set detail counts as three sets.
          var n = parseInt(ex.sets, 10);
          if (sets.length === 1 && n > 1 && n < 30) sets = Array.from({ length: n }, function () { return sets[0]; });
          sets = sets.filter(function (x) { return x.reps; }).map(function (x) {
            return [Math.round((x.weight || 0) * f * 10) / 10, x.reps];
          });
          if (!sets.length) return;
          var name = canonical(ex.name, library);
          exercises[name] = (exercises[name] || []).concat(sets);
        });
        if (!Object.keys(exercises).length) return null;
        return { date: date, exercises: exercises, day: dayTypeFor(s.title, exercises) };
      }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    },

    /** Weight PRs entered by hand in earlier versions. */
    records: function () {
      var rows = window.PRLog ? window.PRLog.getRecords() || [] : [];
      return rows.map(function (r) {
        var name = r && (r.exercise || r.eventLabel);
        var w = r && parseFloat(r.weight);
        var date = day(r);
        if (!name || !(w > 0) || !date) return null;
        return { name: canonical(name, library), w: Math.round(w * unitFactor(r.unit, legacyUnit) * 10) / 10, date: date };
      }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    },

    /** Saves a finished workout to the account (offline-safe; the log retries on next sync). */
    saveWorkout: function (w) {
      return window.WorkoutLog.addSession({
        date: w.date,
        title: w.day,
        unit: 'lb',
        durationSeconds: w.seconds,
        exercises: Object.keys(w.exercises).map(function (name) {
          var sets = w.exercises[name];
          return {
            name: name, sets: sets.length, reps: sets[0][1], weight: sets[0][0],
            setWeights: sets.map(function (s) { return s[0]; }),
            setReps: sets.map(function (s) { return s[1]; })
          };
        })
      });
    },

    profile: function () {
      var u = user();
      var w = parseFloat(u.weight);
      return {
        first: u.firstName || u.username || '',
        last: u.lastName || '',
        email: u.email || '',
        weight: w > 0 ? w * (u.measurement === 'metric' ? LB_PER_KG : 1) : null,
        birthday: String(u.dateOfBirth || '').slice(0, 10)
      };
    },

    /** Resolves on success; rejects with a message that can be shown to the user. */
    saveProfile: function (patch) {
      return window.apiPut('/users/' + user().id, patch).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok) throw new Error(body.error || 'Could not save. Try again.');
          window.setCurrentUser(Object.assign({}, user(), body));
        });
      }, function () { throw new Error('You’re offline. Try again when you’re connected.'); });
    },

    /** The account stores whole units in the measurement system it was set up with. */
    saveWeight: function (lb) {
      return this.saveProfile({ weight: Math.round(user().measurement === 'metric' ? lb / LB_PER_KG : lb) });
    },

    post: function (path, body) {
      return window.apiPost(path, body).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
          return data;
        });
      }, function () { throw new Error('You’re offline. Try again when you’re connected.'); });
    },

    requestPasswordReset: function () { return this.post('/users/forgot-password', { email: user().email }); },
    requestDeletion: function () { return this.post('/users/' + user().id + '/request-account-deletion', {}); },

    remindersOn: function () { return user().notifyPush === true; },
    /** Resolves to the state that actually took effect. days: 0 = Monday. */
    setReminders: function (on, days) {
      var push = window.StrongmanPush;
      if (on && (!push || !push.canUsePush())) return Promise.resolve(false);
      return Promise.resolve(on ? push.subscribe() : push ? push.unsubscribe() : null).then(function (res) {
        if (on && !(res && res.ok)) return false;
        try { localStorage.setItem('strongman-home-notify-push', on ? '1' : '0'); } catch (e) {}
        var prev = user().reminderSchedule || {};
        return window.AppData.saveProfile({
          notifyPush: on,
          reminderSchedule: {
            enabled: on,
            time: prev.time || '09:00',
            frequency: 'custom',
            customDays: (days || [0, 1, 2, 3, 4]).map(function (d) { return (d + 1) % 7; })
          }
        }).then(function () { return on; });
      }).catch(function () { return !on; });
    },

    signOut: function () { window.strongmanLogout(); },

    sync: function () {
      return window.TrainingSync ? window.TrainingSync.syncAll() : Promise.resolve();
    }
  };
})();
