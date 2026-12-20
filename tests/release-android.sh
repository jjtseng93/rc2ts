#!/usr/bin/env bash
# Run in native Termux. Keep the tested tarball and outputs for inspection.
set -euo pipefail
cd "$(dirname "$0")/.."
pr=${BUNPROOT:-"$HOME/bunproot/proot"}
test -x "$pr"
work=$(mktemp -d "$HOME/rc2ts-android.XXXXXXXX")
echo "$work"
app="$work/app"
solo="$work/solo"
mkdir -p "$app" "$solo"
npm pack --offline --ignore-scripts --silent --pack-destination "$work"
(cd "$app" && npm install --offline --ignore-scripts --no-audit --no-fund --no-package-lock "$work"/*.tgz)
pkg="$app/node_modules/@drxiaozhi/rustc"
test ! -d "$pkg/compiler"
for file in LICENSE LICENSE-RUST/LICENSE-APACHE LICENSE-RUST/LICENSE-MIT LICENSE-RUST/COPYRIGHT NOTICE.md README.md output/tsconfig.json; do
  test -s "$pkg/$file"
done

cat > "$app/unicode.rs" <<'RS'
// hello.rs
//! 臺灣 🇹🇼
/** 範例 /* 巢狀 */ */
fn main() { println!("Hello, 👩🏽‍💻 // /* */"); }
RS
cat > "$app/branches.rs" <<'RS'
fn classify(n: i32) -> i32 {
    match n { -1 => 3, 0 | 1 => 4, _ => n }
}
fn count(mut n: i32) -> i32 {
    loop {
        n += 1;
        if n < 3 { continue; }
        break n;
    }
}
fn main() {
    println!("{} {} {} {}", classify(-1), classify(0), classify(9), count(0));
}
RS
# Additional LLVM formatting coverage, outside the common subset.
cat > "$app/mixed.rs" <<'RS'
fn main() {
    /* 加法、餘數 /* UTF-8 */ */
    let mut 金額 = 15u32;
    金額 *= 2;
    let x: f64 = 8.25 % 3.0;
    let ok = 金額 >= 30 && x <= 2.25;
    let label = "🚀成功";
    println!("{label:.1} {金額} {x:.2} {ok}");
}
RS
printf 'Hello, world!\n' > "$work/hello.expected"
printf '30\n' > "$work/arithmetic.expected"
printf 'fib(20) = 6765\ngcd(1071, 462) = 21\n' > "$work/control_flow.expected"
printf 'Hello, 👩🏽‍💻 // /* */\n' > "$work/unicode.expected"
printf '3 4 9 3\n' > "$work/branches.expected"
printf '🚀 30 2.25 true\n' > "$work/mixed.expected"
printf '3 42 🌱\n10 true false\n' > "$work/slices.expected"
printf '18\n' > "$work/pointers.expected"
printf 'moved 2\ndrop 2\ndrop 3\n5 8 13\ndrop 1\n' > "$work/drops.expected"
printf '🌳 42\n12 4 4\n24 8\n' > "$work/tree.expected"
printf '🦀 42 2\n' > "$work/generics.expected"
printf '🌱 21 7\n' > "$work/iterator.expected"
printf '✨ 42 42\n' > "$work/closures.expected"
printf '🎯 42 10\n' > "$work/dispatch.expected"
demos="hello arithmetic control_flow slices pointers drops tree generics iterator closures dispatch"
cp tests/fixtures/control_flow.rs "$app/recursive.rs"
cp "$work/control_flow.expected" "$work/recursive.expected"
cases="$demos recursive unicode branches"
# Reuse the same emitted programs with different runtime inputs.
printf 'Hello, 小明🦀!\n' > "$work/hello.args"
printf '10\n' > "$work/arithmetic.args"
printf 'fib(6) = 8\ngcd(4, 2) = 2\n' > "$work/control_flow.args"
printf '3 18 🌱\n10 true false\n' > "$work/slices.args"
printf '20\n' > "$work/pointers.args"
printf 'moved 2\ndrop 2\ndrop 3\n2 6 4\ndrop 1\n' > "$work/drops.args"
printf '🌳 18\n12 4 4\n24 8\n' > "$work/tree.args"
printf '🦀 16 2\n' > "$work/generics.args"
printf '🌱 0 6\n' > "$work/iterator.args"
printf '✨ 10 14\n' > "$work/closures.args"
printf '🎯 12 6\n' > "$work/dispatch.args"

# Supply the same script to both shells, without mounting a checkout.
emit=$(cat <<'SH'
export HOME=/ TMPDIR=/
if [ -d /node_modules ]; then
  export PATH=/bin:/system/bin
  /bin/bun --revision
  /bin/bun x --no-install @drxiaozhi/rustc --demo-hello > bunx.rs
  rc(){ /bin/bun /node_modules/.bin/rustc "$@"; }
else
  export PATH=/nonexistent
  test ! -x /bin/bun
  test ! -x /bin/node
  rc(){ /rustc "$@"; }
fi
rc --demo-list > list
rc --readme > readme
rc --version > version
for doc in dev trans roadmap license notice; do rc --docs-$doc > "docs-$doc"; done
rc --explain E0004 > explain
for n in $DEMOS; do rc --demo-$n > "$n.rs"; done
for n in $CASES; do rc "$n.rs" --emit=ts,llvm-ir,mir; done
for target in ts llvm-ir; do
  # PATH is empty in the standalone container. Feed stdin from the shell.
  if rc - --emit="$target=-" > "missing.$target.out" 2> "missing.$target.err" <<'RS'
trait Required { fn read(&self) -> i32; }
fn f<T: Required>(x: T) -> i32 { x.read() }
fn main() { println!("{}", f(7)); }
RS
  then
    exit 1
  fi
  test ! -s "missing.$target.out"
done
rc mixed.rs --emit=llvm-ir,mir
rc --demo-control_flow | rc - --emit=llvm-ir -o pipe.ll
if [ -d /node_modules ]; then
  rc --build-aot >build.log 2>&1 || { cat build.log; exit 1; }
fi
SH
)
"$pr" --android-container "$app" -w / -e "CASES=$cases" -e "DEMOS=$demos" /bin/sh -ec "$emit"
cmp "$app/bunx.rs" examples/hello.rs
cp "$app"/{rustc,unicode.rs,branches.rs,mixed.rs,recursive.rs} "$solo/"
mask=(-b /dev/null:/bin/bun -b /dev/null:/bin/node)
"$pr" --android-container "$solo" -w / -e "CASES=$cases" -e "DEMOS=$demos" "${mask[@]}" /bin/sh -ec "$emit"
for file in examples/*.rs; do
  cmp "$file" "$app/${file##*/}"
  cmp "$file" "$solo/${file##*/}"
done
for file in "$app"/*.{ll,ts,mir} "$app"/{list,readme,explain} "$app"/docs-*; do
  cmp "$file" "$solo/${file##*/}"
done

for root in "$app" "$solo"; do
  for target in ts llvm-ir; do grep -q E0277 "$root/missing.$target.err"; done
  # Bun is needed to run emitted TypeScript, never to run the AOT compiler.
  "$pr" --android-container "$root" -w / -e "CASES=$cases" -e "DEMOS=$demos" /bin/sh -ec '
    export HOME=/ TMPDIR=/ PATH=/bin:/system/bin
    if [ -d /node_modules ]; then
      rc(){ /bin/bun x --no-install @drxiaozhi/rustc "$@"; }
    else
      rc(){ /rustc "$@"; }
    fi
    rc --demo-control_flow | rc - --emit=ts=- | /bin/bun - > stdin.out
    for n in $CASES; do /bin/bun "$n.ts" > "$n.ts.out" 2> "$n.ts.err"; done
    for n in $DEMOS; do
      set -- 6 4 2
      if [ "$n" = hello ]; then set -- "小明🦀"; fi
      /bin/bun - < "$n.ts" > "$n.stdin" 2> "$n.stdin.err"
      /bin/bun "$n.ts" "$@" > "$n.ts.args" 2> "$n.ts.args.err"
    done
  '
  mkdir -p "$root/tools" "$root/tmp" "$root$PREFIX/bin" "$root$PREFIX/lib"
  cat > "$root/tools/clang" <<'SHIM'
#!/system/bin/sh
exec "$PREFIX/bin/clang" -no-canonical-prefixes "$@"
SHIM
  chmod 700 "$root/tools/clang"
  extra=()
  if [ "$root" = "$solo" ]; then extra=("${mask[@]}"); fi
  "$pr" --android-container "$root" -w / -e "PREFIX=$PREFIX" -e "CASES=$cases" -e "DEMOS=$demos" \
    "${extra[@]}" -b /dev/null:/dev/null \
    -b "$(realpath "$PREFIX/bin/clang"):$PREFIX/bin/clang" \
    -b "$(realpath "$PREFIX/bin/ld.lld"):$PREFIX/bin/ld.lld" \
    -b "$PREFIX/lib:$PREFIX/lib" /bin/sh -ec '
      export HOME=/ TMPDIR=/tmp PATH="/tools:$PREFIX/bin:/system/bin"
      for n in $CASES mixed pipe; do
        clang -Wno-override-module "$n.ll" -lm -o "$n"
        "/$n" > "$n.ll.out" 2> "$n.ll.err"
      done
      for n in $DEMOS; do
        set -- 6 4 2
        if [ "$n" = hello ]; then set -- "小明🦀"; fi
        "/$n" "$@" > "$n.ll.args" 2> "$n.ll.args.err"
      done
      if [ -d /node_modules ]; then
        /bin/bun /node_modules/.bin/rustc control_flow.rs -o linked
      else
        /rustc control_flow.rs -o linked
      fi
      /linked > linked.out 2> linked.err
    '
  for n in $cases; do
    cmp "$work/$n.expected" "$root/$n.ts.out"
    test ! -s "$root/$n.ts.err"
  done
  for n in $cases mixed; do
    cmp "$work/$n.expected" "$root/$n.ll.out"
    test ! -s "$root/$n.ll.err"
  done
  for n in $demos; do
    cmp "$work/$n.expected" "$root/$n.stdin"
    test ! -s "$root/$n.stdin.err"
    for mode in ts ll; do
      cmp "$work/$n.args" "$root/$n.$mode.args"
      test ! -s "$root/$n.$mode.args.err"
    done
  done
  cmp "$work/control_flow.expected" "$root/stdin.out"
  for n in pipe.ll linked; do
    cmp "$work/control_flow.expected" "$root/$n.out"
    test ! -s "$root/$n.err"
  done
  echo "PASS ${root##*/}: $cases"
done
bun tests/example-audit.ts "$app" "$solo"
# Both isolated compilers produced byte-identical TS. Audit each demo once.
probes=()
for n in $demos; do probes+=("$app/$n.ts"); done
bun tests/native-audit.ts "${probes[@]}"
sha256sum "$work"/*.tgz
