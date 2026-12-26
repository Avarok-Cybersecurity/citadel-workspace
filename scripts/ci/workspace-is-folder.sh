#!/usr/bin/env bash
# Makes this checkout's whole tree one folder of it, as if that folder's own repository had been
# checked out: the folder's workflows then run here as written (working directories, local actions,
# cache paths, hashFiles). The generated workflows call it (scripts/build-folded-workflows.mjs) as
#   bash -c "$(cat scripts/ci/workspace-is-folder.sh)" _ <folder> [<base branch>]
# and not as a file, because it removes itself from the checkout.
#
# With a base branch, origin/<base branch> becomes a commit holding the folder as it was before this
# change (the checkout's first parent: a pull request's merge commit and a queue commit both have
# master there), and the workspace its child, so a check that compares the two sees this change.
# A parent without the folder takes origin/<base branch>'s folder instead; with no such ref there is
# no telling whether the folder is new, which is an error. When there is no earlier copy (the folder
# is new) or it is the head's own tree, the base is the head's tree, so origin/<base branch> stays a
# parent of the workspace for every step that reads it (merge-base, history and lock-file gates),
# and the decision is recorded as git config workspace-is-folder.base: "compare" or "none". A check
# that times base against head reads it and takes its no-base path on "none", instead of timing the
# same code twice and reporting the runner's noise as a change.
set -euo pipefail
folder="$1"
base_branch="${2:-}"
commit() { git -c user.name=ci -c user.email=ci@localhost commit-tree "$@"; }
tree=$(git rev-parse --verify "HEAD:$folder")
parent=()
if [ -n "$base_branch" ]; then
  ref="refs/remotes/origin/$base_branch"
  git rev-parse --verify -q "HEAD^1^{commit}" >/dev/null \
    || { echo "workspace-is-folder: HEAD's parent is not here; check out with fetch-depth 2 or more" >&2; exit 1; }
  if base_tree=$(git rev-parse --verify -q "HEAD^1:$folder"); then
    from="HEAD's parent"
  elif ! git rev-parse --verify -q "$ref^{commit}" >/dev/null; then
    echo "workspace-is-folder: HEAD's parent has no $folder/ and there is no $ref to take the base from; check out with fetch-depth 0" >&2
    exit 1
  elif base_tree=$(git rev-parse --verify -q "$ref:$folder"); then
    from="$ref"
  else
    base_tree=$tree
    from="nowhere: $folder/ is new (neither HEAD's parent nor $ref has it)"
  fi
  if [ "$base_tree" = "$tree" ]; then
    git config workspace-is-folder.base none
    echo "workspace-is-folder: base tree == head tree ($tree, from $from): no comparison"
  else
    git config workspace-is-folder.base compare
    echo "workspace-is-folder: the base is $folder/ from $from, tree $base_tree"
  fi
  base=$(commit -m "$folder before this change" "$base_tree")
  git update-ref "$ref" "$base"
  parent=(-p "$base")
fi
head=$(commit ${parent[@]+"${parent[@]}"} -m "$folder" "$tree")
git checkout -q --detach "$head"
git clean -qfdx
echo "workspace-is-folder: the workspace is $folder, tree $tree"
