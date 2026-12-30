// UTF-8 operations on validated slices. Keep prefix/single-scalar lookups
// as views, including the chars().collect::<Vec<char>>()[i] idiom.
export function fileCharsLLVM(prefix:string){
  const fn='@"crate::'+prefix;
  return `
define internal i64 @io.advance(%slice %s, i64 %limit, i1 %count) {
entry:
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  br label %loop
loop:
  %pos = phi i64 [ 0, %entry ], [ %next, %step ]
  %i = phi i64 [ 0, %entry ], [ %inc, %step ]
  %eof = icmp eq i64 %pos, %n
  %end = icmp eq i64 %i, %limit
  %done = or i1 %eof, %end
  br i1 %done, label %finish, label %step
step:
  %ch = call %io.step @io.decode(ptr %base, i64 %n, i64 %pos)
  %next = extractvalue %io.step %ch, 1
  %inc = add i64 %i, 1
  br label %loop
finish:
  %result = select i1 %count, i64 %i, i64 %pos
  ret i64 %result
}

define internal i64 ${fn}char_count"(%slice %s) {
  %n = call i64 @io.advance(%slice %s, i64 -1, i1 true)
  ret i64 %n
}

; The caller advances by the byte length of the returned scalar. Looking
; up the nth character from the beginning each time would be quadratic.
define internal %slice ${fn}char_next"(%slice %s, i64 %pos) {
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 %pos)
  %end = extractvalue %io.step %step, 1
  %r = call %slice @io.slice(ptr %base, i64 %pos, i64 %end)
  ret %slice %r
}

define internal i64 ${fn}char_code"(%slice %s) {
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %empty = icmp eq i64 %n, 0
  br i1 %empty, label %bad, label %decode
decode:
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 0)
  %end = extractvalue %io.step %step, 1
  %single = icmp eq i64 %n, %end
  br i1 %single, label %ok, label %bad
bad:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
ok:
  %code = extractvalue %io.step %step, 0
  %value = zext i32 %code to i64
  ret i64 %value
}

define internal %slice ${fn}char_take"(%slice %s, i64 %limit) {
  %end = call i64 @io.advance(%slice %s, i64 %limit, i1 false)
  %r = insertvalue %slice %s, i64 %end, 1
  ret %slice %r
}

define internal %slice ${fn}char_at"(%slice %s, i64 %i) {
  %n = extractvalue %slice %s, 1
  %pos = call i64 @io.advance(%slice %s, i64 %i, i1 false)
  %within = icmp ult i64 %pos, %n
  br i1 %within, label %get, label %missing
missing:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
get:
  %r = call %slice ${fn}char_next"(%slice %s, i64 %pos)
  ret %slice %r
}

define internal i64 ${fn}char_vec"(%slice %s) {
entry:
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %v = call i64 ${fn}vec_new"()
  br label %loop
loop:
  %pos = phi i64 [ 0, %entry ], [ %end, %add ]
  %done = icmp eq i64 %pos, %n
  br i1 %done, label %finish, label %add
add:
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 %pos)
  %end = extractvalue %io.step %step, 1
  %r = call %slice @io.slice(ptr %base, i64 %pos, i64 %end)
  call void ${fn}vec_push"(i64 %v, %slice %r)
  br label %loop
finish:
  ret i64 %v
}

define internal i1 @io.boundary(ptr %base, i64 %length, i64 %pos) {
  %end = icmp eq i64 %pos, %length
  br i1 %end, label %yes, label %check
yes:
  ret i1 true
check:
  %p = getelementptr i8, ptr %base, i64 %pos
  %byte = load i8, ptr %p
  %tag = and i8 %byte, -64
  %start = icmp ne i8 %tag, -128
  ret i1 %start
}

define internal %slice ${fn}slice"(%slice %s, i64 %lo, i64 %hi) {
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %ordered = icmp ule i64 %lo, %hi
  %fits = icmp ule i64 %hi, %n
  %inside = and i1 %ordered, %fits
  br i1 %inside, label %check, label %bad
check:
  %start = call i1 @io.boundary(ptr %base, i64 %n, i64 %lo)
  %end = call i1 @io.boundary(ptr %base, i64 %n, i64 %hi)
  %valid = and i1 %start, %end
  br i1 %valid, label %get, label %bad
bad:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
get:
  %out = call %slice @io.slice(ptr %base, i64 %lo, i64 %hi)
  ret %slice %out
}
`;
}
