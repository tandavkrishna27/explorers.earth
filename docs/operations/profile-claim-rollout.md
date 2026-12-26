# Profile claim rollout

Before activating the public claim route, check the target environment for an existing `claim` profile handle or handle redirect. Verify that its public profile and redirect destinations still resolve, including legacy paths that may reach `/claim/continue`. Resolve any collision before activation. The reserved handle rule prevents new assignments of `claim` and does not modify existing handles or redirects.
