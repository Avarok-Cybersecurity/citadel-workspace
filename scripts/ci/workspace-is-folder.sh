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
# A folder the parent does not have yet is compared with itself.
set -euo pipefail
folder="$1"
base_branch="${2:-}"
commit() { git -c user.name=ci -c user.email=ci@localhost commit-tree "$@"; }
tree=$(git rev-parse --verify "HEAD:$folder")
parent=()
if [ -n "$base_branch" ]; then
  git rev-parse --verify -q "HEAD^1^{commit}" >/dev/null \
    || { echo "workspace-is-folder: HEAD's parent is not here; check out with fetch-depth 2 or more" >&2; exit 1; }
  base_tree=$(git rev-parse --verify -q "HEAD^1:$folder") || base_tree=$tree
  base=$(commit -m "$folder before this change" "$base_tree")
  git update-ref "refs/remotes/origin/$base_branch" "$base"
  parent=(-p "$base")
fi
head=$(commit ${parent[@]+"${parent[@]}"} -m "$folder" "$tree")
git checkout -q --detach "$head"
git clean -qfdx
echo "workspace-is-folder: the workspace is $folder, tree $tree"
