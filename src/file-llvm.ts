// Temporary target-side std support for the 64-bit %slice ABI. Only argv
// and the copy passed to fopen use C strings. Text may contain NUL bytes.
// File slices and their subslices borrow storage until main exits.
export function fileLLVM(prefix:string,os:string,hasSnprintf:boolean):string {
  const errno=os==="android"?"__errno":os==="darwin"?"__error":"__errno_location";
  const fn='@"crate::'+prefix;
  return `
declare ptr @${errno}()
declare ptr @strerror(i32)
${hasSnprintf?"":"declare i32 @snprintf(ptr, i64, ptr, ...)"}
declare i64 @strlen(ptr)
declare ptr @memchr(ptr, i32, i64)
declare i32 @memcmp(ptr, ptr, i64)
declare ptr @memcpy(ptr, ptr, i64)
declare ptr @malloc(i64)
declare ptr @realloc(ptr, i64)
declare void @free(ptr)
declare ptr @fopen(ptr, ptr)
declare i64 @fread(ptr, i64, i64, ptr)
declare i32 @ferror(ptr)
declare i32 @fclose(ptr)

@io.files = internal global ptr null
@io.mode = private constant [3 x i8] c"rb\\00"
@io.index = private constant [44 x i8] c"thread 'main' panicked: index out of bounds\\0A"
@io.argv = private constant [47 x i8] c"thread 'main' panicked: invalid UTF-8 argument\\0A"
@io.encoding = private constant [34 x i8] c"stream did not contain valid UTF-8"
@io.nul = private constant [42 x i8] c"file name contained an unexpected NUL byte"
@io.format = private constant [17 x i8] c"%s (os error %d)\\00"
@io.panic = private constant [24 x i8] c"thread 'main' panicked: "
@io.sep = private constant [2 x i8] c": "
@io.newline = private constant [1 x i8] c"\\0A"
@io.oom = private constant [18 x i8] c"allocation failed\\0A"

; Keep all borrowed data live through the last call in main. Each node
; owns its preceding link followed by the naturally aligned payload.
define internal ptr @io.alloc(i64 %size) {
entry:
  %fits = icmp ult i64 %size, 9223372036854775800
  br i1 %fits, label %reserve, label %oom
reserve:
  %total = add i64 %size, 8
  %buf = call ptr @malloc(i64 %total)
  %ok = icmp ne ptr %buf, null
  br i1 %ok, label %save, label %oom
oom:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.oom, i64 18 })
  unreachable
save:
  %prev = load ptr, ptr @io.files
  store ptr %prev, ptr %buf
  store ptr %buf, ptr @io.files
  %data = getelementptr ptr, ptr %buf, i64 1
  ret ptr %data
}

define internal void ${fn}cleanup"() {
entry:
  call void @io.close_readers()
  %head = load ptr, ptr @io.files
  store ptr null, ptr @io.files
  br label %loop
loop:
  %p = phi ptr [ %head, %entry ], [ %next, %drop ]
  %done = icmp eq ptr %p, null
  br i1 %done, label %end, label %drop
drop:
  %next = load ptr, ptr %p
  call void @free(ptr %p)
  br label %loop
end:
  ret void
}

define internal void @io.fail(%slice %message, %slice %reason) noreturn {
  call void @write_slice(i32 2, %slice %message)
  call void @write_slice(i32 2, %slice %reason)
  call void ${fn}cleanup"()
  call void @exit(i32 101)
  unreachable
}

define internal %slice @io.slice(ptr %base, i64 %start, i64 %end) {
  %p = getelementptr i8, ptr %base, i64 %start
  %n = sub i64 %end, %start
  %s = insertvalue %slice poison, ptr %p, 0
  %result = insertvalue %slice %s, i64 %n, 1
  ret %slice %result
}

${utf8}
define internal i64 ${fn}argc"() {
  %count = load i64, ptr @args.count
  ret i64 %count
}

define internal %slice ${fn}arg"(i64 %index) {
  %count = load i64, ptr @args.count
  %exists = icmp ult i64 %index, %count
  br i1 %exists, label %read, label %missing
missing:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
read:
  %argv = load ptr, ptr @args.base
  %slot = getelementptr ptr, ptr %argv, i64 %index
  %p = load ptr, ptr %slot
  %n = call i64 @strlen(ptr %p)
  %ok = call i1 @io.valid(ptr %p, i64 %n)
  br i1 %ok, label %done, label %invalid
invalid:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.argv, i64 47 })
  unreachable
done:
  %s = call %slice @io.slice(ptr %p, i64 0, i64 %n)
  ret %slice %s
}

define internal i64 @io.os_error(i32 %code) {
entry:
  %reason = call ptr @strerror(i32 %code)
  %count = call i32 (ptr, i64, ptr, ...) @snprintf(ptr null, i64 0, ptr @io.format, ptr %reason, i32 %code)
  %ok = icmp sgt i32 %count, 0
  br i1 %ok, label %format, label %fallback
format:
  %len = zext i32 %count to i64
  %cap = add i64 %len, 1
  %dest = call ptr @io.alloc(i64 %cap)
  call i32 (ptr, i64, ptr, ...) @snprintf(ptr %dest, i64 %cap, ptr @io.format, ptr %reason, i32 %code)
  %message = call %slice @io.slice(ptr %dest, i64 0, i64 %len)
  %number = zext i32 %code to i64
  %err = call i64 ${fn}new_result"(i8 2, i64 %number, %slice %message)
  ret i64 %err
fallback:
  %bytes = call i64 @strlen(ptr %reason)
  %text = call %slice @io.slice(ptr %reason, i64 0, i64 %bytes)
  %other = call i64 ${fn}err"(%slice %text)
  ret i64 %other
}

define internal void @io.expect(i64 %result, %slice %message) {
  %ok = call i1 ${fn}is_ok"(i64 %result)
  br i1 %ok, label %read, label %panic
read:
  ret void
panic:
  %reason = call %slice ${fn}error"(i64 %result)
  call void @write_slice(i32 2, %slice { ptr @io.panic, i64 24 })
  call void @write_slice(i32 2, %slice %message)
  call void @write_slice(i32 2, %slice { ptr @io.sep, i64 2 })
  call void @io.fail(%slice %reason, %slice { ptr @io.newline, i64 1 })
  unreachable
}

define internal %slice ${fn}expect_text"(i64 %result, %slice %message) {
  call void @io.expect(i64 %result, %slice %message)
  %payload = call %slice ${fn}text_value"(i64 %result)
  ret %slice %payload
}

define internal i64 ${fn}expect_value"(i64 %result, %slice %message) {
  call void @io.expect(i64 %result, %slice %message)
  %payload = call i64 ${fn}value"(i64 %result)
  ret i64 %payload
}

; Share validation with canonicalize and metadata. The returned pointer
; is NUL terminated, owned by the caller and freed after the libc call.
define internal i64 @io.c_path(%slice %path) {
entry:
  %base = extractvalue %slice %path, 0
  %len = extractvalue %slice %path, 1
  %empty = icmp eq i64 %len, 0
  br i1 %empty, label %missing, label %check
missing:
  %enoent = call i64 @io.os_error(i32 2)
  ret i64 %enoent
check:
  %zero = call ptr @memchr(ptr %base, i32 0, i64 %len)
  %clean = icmp eq ptr %zero, null
  br i1 %clean, label %copy, label %nul
nul:
  %name_error = call i64 ${fn}err"(%slice { ptr @io.nul, i64 42 })
  ret i64 %name_error
copy:
  %size = add i64 %len, 1
  %name = call ptr @malloc(i64 %size)
  %allocated = icmp ne ptr %name, null
  br i1 %allocated, label %open, label %alloc_error
open:
  call ptr @memcpy(ptr %name, ptr %base, i64 %len)
  %tail = getelementptr i8, ptr %name, i64 %len
  store i8 0, ptr %tail
  %raw = ptrtoint ptr %name to i64
  %result = call i64 ${fn}ok"(i64 %raw)
  ret i64 %result
alloc_error:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.oom, i64 18 })
  unreachable
}

; Shared open/errno boundary for whole-file reads and buffered readers.
define internal i64 @io.open(%slice %path) {
  %c_path = call i64 @io.c_path(%slice %path)
  %ok = call i1 ${fn}is_ok"(i64 %c_path)
  br i1 %ok, label %open, label %invalid
invalid:
  ret i64 %c_path
open:
  %raw = call i64 ${fn}value"(i64 %c_path)
  %name = inttoptr i64 %raw to ptr
  %errno = call ptr @${errno}()
  %file = call ptr @fopen(ptr %name, ptr @io.mode)
  %open_code = load i32, ptr %errno
  call void @free(ptr %name)
  %opened = icmp ne ptr %file, null
  br i1 %opened, label %done, label %unopened
done:
  %handle = ptrtoint ptr %file to i64
  %result = call i64 ${fn}ok"(i64 %handle)
  ret i64 %result
unopened:
  %open_error = call i64 @io.os_error(i32 %open_code)
  ret i64 %open_error
}

define internal i64 ${fn}read_to_string"(%slice %path) {
  %out = call i64 @io.read_file(%slice %path, i1 true)
  ret i64 %out
}
define internal i64 ${fn}read"(%slice %path) {
  %out = call i64 @io.read_file(%slice %path, i1 false)
  ret i64 %out
}
define internal i64 @io.read_file(%slice %path, i1 %text) {
entry:
  %errno = call ptr @${errno}()
  %opened = call i64 @io.open(%slice %path)
  %success_open = call i1 ${fn}is_ok"(i64 %opened)
  br i1 %success_open, label %open, label %unopened
unopened:
  ret i64 %opened
open:
  %handle = call i64 ${fn}value"(i64 %opened)
  %file = inttoptr i64 %handle to ptr
  br label %grow
grow:
  %old = phi ptr [ null, %open ], [ %buf, %read ]
  %used = phi i64 [ 0, %open ], [ %cap, %read ]
  %cap = phi i64 [ 8192, %open ], [ %twice, %read ]
  %fits = icmp ult i64 %cap, 9223372036854775800
  br i1 %fits, label %reserve, label %oom
reserve:
  %bytes = add i64 %cap, 8
  %buf = call ptr @realloc(ptr %old, i64 %bytes)
  %ok = icmp ne ptr %buf, null
  br i1 %ok, label %read, label %oom
oom:
  call void @free(ptr %old)
  call i32 @fclose(ptr %file)
  br label %alloc_error
alloc_error:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.oom, i64 18 })
  unreachable
read:
  %data = getelementptr ptr, ptr %buf, i64 1
  %dest = getelementptr i8, ptr %data, i64 %used
  %left = sub i64 %cap, %used
  %n = call i64 @fread(ptr %dest, i64 1, i64 %left, ptr %file)
  %full = icmp eq i64 %n, %left
  %twice = shl i64 %cap, 1
  br i1 %full, label %grow, label %close
close:
  %prev = load ptr, ptr @io.files
  store ptr %prev, ptr %buf
  store ptr %buf, ptr @io.files
  %read_code = load i32, ptr %errno
  %error = call i32 @ferror(ptr %file)
  %closed = call i32 @fclose(ptr %file)
  %close_code = load i32, ptr %errno
  %status = or i32 %error, %closed
  %success = icmp eq i32 %status, 0
  br i1 %success, label %validate, label %failed
validate:
  %total = add i64 %used, %n
  br i1 %text, label %utf8, label %done
utf8:
  %valid = call i1 @io.valid(ptr %data, i64 %total)
  br i1 %valid, label %done, label %invalid
done:
  %s = call %slice @io.slice(ptr %data, i64 0, i64 %total)
  %result = call i64 ${fn}ok_text"(%slice %s)
  ret i64 %result
invalid:
  %bad = call i64 ${fn}err"(%slice { ptr @io.encoding, i64 34 })
  ret i64 %bad
failed:
  %read_failed = icmp ne i32 %error, 0
  %code = select i1 %read_failed, i32 %read_code, i32 %close_code
  %read_error = call i64 @io.os_error(i32 %code)
  ret i64 %read_error
}

define internal i64 ${fn}len"(%slice %s) {
  %n = extractvalue %slice %s, 1
  ret i64 %n
}

define internal i64 ${fn}line_end"(%slice %s, i64 %start) {
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %more = icmp ult i64 %start, %n
  br i1 %more, label %search, label %eof
search:
  %p = getelementptr i8, ptr %base, i64 %start
  %left = sub i64 %n, %start
  %lf = call ptr @memchr(ptr %p, i32 10, i64 %left)
  %found = icmp ne ptr %lf, null
  br i1 %found, label %hit, label %eof
hit:
  %a = ptrtoint ptr %base to i64
  %b = ptrtoint ptr %lf to i64
  %end = sub i64 %b, %a
  ret i64 %end
eof:
  ret i64 %n
}

define internal %slice ${fn}line"(%slice %s, i64 %start, i64 %end) {
entry:
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %inside = icmp ult i64 %end, %n
  %any = icmp ult i64 %start, %end
  %test = and i1 %inside, %any
  br i1 %test, label %check, label %finish
check:
  %last = sub i64 %end, 1
  %p = getelementptr i8, ptr %base, i64 %last
  %c = load i8, ptr %p
  %cr = icmp eq i8 %c, 13
  %stop_ptr = getelementptr i8, ptr %base, i64 %end
  %terminator = load i8, ptr %stop_ptr
  %lf = icmp eq i8 %terminator, 10
  %crlf = and i1 %cr, %lf
  %boundary = select i1 %crlf, i64 %last, i64 %end
  br label %finish
finish:
  %stop = phi i64 [ %end, %entry ], [ %boundary, %check ]
  %slice = call %slice @io.slice(ptr %base, i64 %start, i64 %stop)
  ret %slice %slice
}

define internal i1 ${fn}contains"(%slice %s, %slice %pattern) {
  %found = call i1 @io.search(%slice %s, %slice %pattern, i1 false)
  ret i1 %found
}

define internal i1 ${fn}starts_with"(%slice %s, %slice %pattern) {
  %found = call i1 @io.search(%slice %s, %slice %pattern, i1 true)
  ret i1 %found
}

define internal i1 @io.search(%slice %s, %slice %pattern, i1 %prefix) {
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %needle = extractvalue %slice %pattern, 0
  %m = extractvalue %slice %pattern, 1
  %empty = icmp eq i64 %m, 0
  br i1 %empty, label %yes, label %check
check:
  %fits = icmp ule i64 %m, %n
  br i1 %fits, label %start, label %no
start:
  %c = load i8, ptr %needle
  %byte = zext i8 %c to i32
  %limit = sub i64 %n, %m
  %last = select i1 %prefix, i64 0, i64 %limit
  %end = getelementptr i8, ptr %base, i64 %last
  %stop = ptrtoint ptr %end to i64
  br label %find
find:
  %p = phi ptr [ %base, %start ], [ %next, %again ]
  %at = ptrtoint ptr %p to i64
  %left = sub i64 %stop, %at
  %length = add i64 %left, 1
  %hit = call ptr @memchr(ptr %p, i32 %byte, i64 %length)
  %exists = icmp ne ptr %hit, null
  br i1 %exists, label %compare, label %no
compare:
  %diff = call i32 @memcmp(ptr %hit, ptr %needle, i64 %m)
  %same = icmp eq i32 %diff, 0
  br i1 %same, label %yes, label %again
again:
  %next = getelementptr i8, ptr %hit, i64 1
  %done = icmp eq ptr %hit, %end
  br i1 %done, label %no, label %find
yes:
  ret i1 true
no:
  ret i1 false
}

define internal %slice ${fn}trim"(%slice %s) {
  %base = extractvalue %slice %s, 0
  %bounds = call %io.bounds @io.scan(%slice %s, i1 false)
  %first = extractvalue %io.bounds %bounds, 0
  %last = extractvalue %io.bounds %bounds, 1
  %slice = call %slice @io.slice(ptr %base, i64 %first, i64 %last)
  ret %slice %slice
}

define internal %slice ${fn}trim_start"(%slice %s) {
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %bounds = call %io.bounds @io.scan(%slice %s, i1 true)
  %first = extractvalue %io.bounds %bounds, 0
  %slice = call %slice @io.slice(ptr %base, i64 %first, i64 %n)
  ret %slice %slice
}

define internal i64 ${fn}words"(%slice %s) {
  %bounds = call %io.bounds @io.scan(%slice %s, i1 false)
  %count = extractvalue %io.bounds %bounds, 2
  ret i64 %count
}
`;
}

// The second field is the next byte offset (zero on malformed UTF-8).
// Decode once for both validation and Unicode White_Space classification.
const utf8=`
%io.step = type { i32, i64 }
%io.bounds = type { i64, i64, i64 }

define internal %io.step @io.decode(ptr %base, i64 %n, i64 %start) {
entry:
  %p = getelementptr i8, ptr %base, i64 %start
  %lead = load i8, ptr %p
  %a = zext i8 %lead to i32
  %ascii = icmp ult i32 %a, 128
  %next = add i64 %start, 1
  br i1 %ascii, label %finish, label %multi
multi:
  %range = sub i32 %a, 194
  %lead_ok = icmp ule i32 %range, 50
  %two = icmp ult i32 %a, 224
  %three = icmp ult i32 %a, 240
  %wide = select i1 %three, i64 3, i64 4
  %width = select i1 %two, i64 2, i64 %wide
  %left = sub i64 %n, %start
  %enough = icmp uge i64 %left, %width
  %valid = and i1 %lead_ok, %enough
  %wide_mask = select i1 %three, i32 15, i32 7
  %mask = select i1 %two, i32 31, i32 %wide_mask
  %bits = and i32 %a, %mask
  %end = add i64 %start, %width
  br i1 %valid, label %tail, label %bad
tail:
  %i = phi i64 [ %next, %multi ], [ %inc, %append ]
  %cp = phi i32 [ %bits, %multi ], [ %value, %append ]
  %ptr = getelementptr i8, ptr %base, i64 %i
  %b = load i8, ptr %ptr
  %payload = sub i8 %b, 128
  %continuation = icmp ult i8 %payload, 64
  br i1 %continuation, label %append, label %bad
append:
  %low = zext i8 %payload to i32
  %high = shl i32 %cp, 6
  %value = or i32 %high, %low
  %inc = add i64 %i, 1
  %complete = icmp eq i64 %inc, %end
  br i1 %complete, label %check, label %tail
check:
  %wide_min = select i1 %three, i32 2048, i32 65536
  %min = select i1 %two, i32 128, i32 %wide_min
  %shortest = icmp uge i32 %value, %min
  %unicode = icmp ule i32 %value, 1114111
  %distance = sub i32 %value, 55296
  %scalar = icmp uge i32 %distance, 2048
  %fits = and i1 %shortest, %unicode
  %ok = and i1 %fits, %scalar
  br i1 %ok, label %finish, label %bad
finish:
  %ch = phi i32 [ %a, %entry ], [ %value, %check ]
  %stop = phi i64 [ %next, %entry ], [ %end, %check ]
  %pair = insertvalue %io.step poison, i32 %ch, 0
  %result = insertvalue %io.step %pair, i64 %stop, 1
  ret %io.step %result
bad:
  ret %io.step zeroinitializer
}

define internal i1 @io.valid(ptr %base, i64 %n) {
entry:
  br label %loop
loop:
  %i = phi i64 [ 0, %entry ], [ %next, %read ]
  %done = icmp eq i64 %i, %n
  br i1 %done, label %yes, label %read
read:
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 %i)
  %next = extractvalue %io.step %step, 1
  %valid = icmp ne i64 %next, 0
  br i1 %valid, label %loop, label %no
yes:
  ret i1 true
no:
  ret i1 false
}

define internal i1 @io.white(i32 %ch) {
  %tab = sub i32 %ch, 9
  %control = icmp ult i32 %tab, 5
  %quad = sub i32 %ch, 8192
  %spacing = icmp ult i32 %quad, 11
  %range = or i1 %control, %spacing
  switch i32 %ch, label %other [
    i32 32, label %yes
    i32 133, label %yes
    i32 160, label %yes
    i32 5760, label %yes
    i32 8232, label %yes
    i32 8233, label %yes
    i32 8239, label %yes
    i32 8287, label %yes
    i32 12288, label %yes
  ]
yes:
  ret i1 true
other:
  ret i1 %range
}

; A validated str yields the first word start, last word end and word count.
define internal %io.bounds @io.scan(%slice %s, i1 %only_start) {
entry:
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  br label %loop
loop:
  %i = phi i64 [ 0, %entry ], [ %next, %read ]
  %first = phi i64 [ %n, %entry ], [ %start, %read ]
  %last = phi i64 [ %n, %entry ], [ %end, %read ]
  %words = phi i64 [ 0, %entry ], [ %count, %read ]
  %gap = phi i1 [ true, %entry ], [ %white, %read ]
  %done = icmp eq i64 %i, %n
  %found = icmp ne i64 %words, 0
  %early = and i1 %only_start, %found
  %stop = or i1 %done, %early
  br i1 %stop, label %finish, label %read
read:
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 %i)
  %next = extractvalue %io.step %step, 1
  %ch = extractvalue %io.step %step, 0
  %white = call i1 @io.white(i32 %ch)
  %keep = or i1 %found, %white
  %start = select i1 %keep, i64 %first, i64 %i
  %end = select i1 %white, i64 %last, i64 %next
  %new = select i1 %white, i1 false, i1 %gap
  %inc = zext i1 %new to i64
  %count = add i64 %words, %inc
  br label %loop
finish:
  %a = insertvalue %io.bounds poison, i64 %first, 0
  %b = insertvalue %io.bounds %a, i64 %last, 1
  %result = insertvalue %io.bounds %b, i64 %words, 2
  ret %io.bounds %result
}
`;
