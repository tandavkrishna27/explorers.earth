'use strict';
const assert = require('node:assert/strict');

// Drop the four deferred relations and all their references. The approval fields,
// checks and index in actions belong only to the future outreach design.
module.exports = function launchModel(data) {
  const deferred = /ops\.(outreach_recipients|invites|recommendation_mentions|delivery_attempts)\b/;
  const launch = data
    .replace(/^Table ops\.\w+ \{[\s\S]*?^}/gm, block => deferred.test(block.split('\n')[0]) ? '' : block)
    .split('\n').filter(line =>
      !(/^Ref:/.test(line) && deferred.test(line)) &&
      !/approved_recipient_id|signed_approval_ref|action_type <> '(cancel_invite|approve_outreach)'/.test(line)
    ).join('\n');
  assert.equal((launch.match(/^Table ops\./gm) || []).length, 18, 'Check launch table selection');
  return launch;
};
