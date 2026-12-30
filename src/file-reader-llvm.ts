// A reader owns a libc FILE and getline's reusable storage. Successful
// byte/line results use one scratch slot per reader, never one per byte.
// Operations which store a line beyond the iteration copy it at that point.
export function fileReaderLLVM(prefix:string,os:string){
  const errno=os==="android"?"__errno":os==="darwin"?"__error":"__errno_location";
  const fn='@"crate::'+prefix;
  return `
declare i64 @getline(ptr, ptr, ptr)
declare i32 @fgetc(ptr)
%io.reader = type { ptr, ptr, i64, ptr, %io.result }
@io.readers = internal global ptr null

define internal i64 ${fn}file_open"(%slice %path) {
  %result = call i64 @io.open(%slice %path)
  %ok = call i1 ${fn}is_ok"(i64 %result)
  br i1 %ok, label %open, label %error
error:
  ret i64 %result
open:
  %raw = call i64 ${fn}value"(i64 %result)
  %file = inttoptr i64 %raw to ptr
  %size = ptrtoint ptr getelementptr (%io.reader, ptr null, i32 1) to i64
  %reader = call ptr @io.alloc(i64 %size)
  %head = load ptr, ptr @io.readers
  %a = insertvalue %io.reader zeroinitializer, ptr %file, 0
  %b = insertvalue %io.reader %a, ptr %head, 3
  store %io.reader %b, ptr %reader
  store ptr %reader, ptr @io.readers
  %handle = ptrtoint ptr %reader to i64
  %r = call i64 ${fn}ok"(i64 %handle)
  ret i64 %r
}

define internal void @io.close_one(ptr %reader) {
  %file = load ptr, ptr %reader
  %present = icmp ne ptr %file, null
  br i1 %present, label %close, label %done
close:
  store ptr null, ptr %reader
  call i32 @fclose(ptr %file)
  br label %done
done:
  ret void
}

define internal void ${fn}close_reader"(i64 %handle) {
  %reader = inttoptr i64 %handle to ptr
  call void @io.close_one(ptr %reader)
  ret void
}

define internal void @io.close_readers() {
entry:
  %head = load ptr, ptr @io.readers
  store ptr null, ptr @io.readers
  br label %loop
loop:
  %p = phi ptr [ %head, %entry ], [ %next, %drop ]
  %empty = icmp eq ptr %p, null
  br i1 %empty, label %done, label %drop
drop:
  %link = getelementptr %io.reader, ptr %p, i32 0, i32 3
  %next = load ptr, ptr %link
  call void @io.close_one(ptr %p)
  %slot = getelementptr %io.reader, ptr %p, i32 0, i32 1
  %buffer = load ptr, ptr %slot
  call void @free(ptr %buffer)
  br label %loop
done:
  ret void
}

; 0 is EOF. Every other return value points to a tagged Result.
define internal i64 @io.next(i64 %handle, i1 %byte, i1 %strip) {
entry:
  %reader = inttoptr i64 %handle to ptr
  %file = load ptr, ptr %reader
  %closed = icmp eq ptr %file, null
  br i1 %closed, label %end, label %start
start:
  %errno = call ptr @${errno}()
  %slot = getelementptr %io.reader, ptr %reader, i32 0, i32 4
  %address = ptrtoint ptr %slot to i64
  br i1 %byte, label %read_byte, label %read_line
read_byte:
  %b = call i32 @fgetc(ptr %file)
  %eof = icmp slt i32 %b, 0
  br i1 %eof, label %finish, label %byte_ok
byte_ok:
  %value = zext i32 %b to i64
  %v = insertvalue %io.result zeroinitializer, i64 %value, 1
  store %io.result %v, ptr %slot
  ret i64 %address
read_line:
  %p = getelementptr %io.reader, ptr %reader, i32 0, i32 1
  %cap = getelementptr %io.reader, ptr %reader, i32 0, i32 2
  %n = call i64 @getline(ptr %p, ptr %cap, ptr %file)
  %empty = icmp sle i64 %n, 0
  br i1 %empty, label %finish, label %check
check:
  %base = load ptr, ptr %p
  %valid = call i1 @io.valid(ptr %base, i64 %n)
  br i1 %valid, label %decode, label %invalid
invalid:
  %bad = call i64 ${fn}err"(%slice { ptr @io.encoding, i64 34 })
  ret i64 %bad
decode:
  %s = call %slice @io.slice(ptr %base, i64 0, i64 %n)
  %last = sub i64 %n, 1
  %lastp = getelementptr i8, ptr %base, i64 %last
  %c = load i8, ptr %lastp
  %lf = icmp eq i8 %c, 10
  %cut = and i1 %strip, %lf
  %stop = select i1 %cut, i64 %last, i64 %n
  %line = call %slice ${fn}line"(%slice %s, i64 0, i64 %stop)
  %tag = insertvalue %io.result zeroinitializer, i8 1, 0
  %text = insertvalue %io.result %tag, %slice %line, 2
  store %io.result %text, ptr %slot
  ret i64 %address
finish:
  %code = load i32, ptr %errno
  %err = call i32 @ferror(ptr %file)
  call void @io.close_one(ptr %reader)
  %normal = icmp eq i32 %err, 0
  br i1 %normal, label %end, label %failed
failed:
  %error = call i64 @io.os_error(i32 %code)
  ret i64 %error
end:
  ret i64 0
}

define internal i64 ${fn}next_line"(i64 %handle) {
  %r = call i64 @io.next(i64 %handle, i1 false, i1 true)
  ret i64 %r
}
define internal i64 ${fn}next_byte"(i64 %handle) {
  %r = call i64 @io.next(i64 %handle, i1 true, i1 false)
  ret i64 %r
}
`;
}

// u8 as char maps each value to the scalar with that code point. This
// deliberately differs from interpreting adjacent bytes as UTF-8 text.
export function byteCharLLVM(prefix:string){
  const bytes:string[]=[];
  for(let i=0;i<256;i++){
    if(i>=128)bytes.push("i8 "+(192|(i>>6)));
    bytes.push("i8 "+(i<128?i:128|(i&63)));
  }
  return `
@io.chars = private constant [384 x i8] [${bytes.join(", ")}]
define internal %slice @"crate::${prefix}byte_char"(i64 %value) {
  %byte = and i64 %value, 255
  %ascii = icmp ult i64 %byte, 128
  %twice = shl i64 %byte, 1
  %wide = sub i64 %twice, 128
  %start = select i1 %ascii, i64 %byte, i64 %wide
  %len = select i1 %ascii, i64 1, i64 2
  %end = add i64 %start, %len
  %s = call %slice @io.slice(ptr @io.chars, i64 %start, i64 %end)
  ret %slice %s
}
`;
}

// A main returning Result<(), E> uses Debug when the error escapes.
// Keep each Result's Display payload intact for programs handling it locally.
export function fileTerminationLLVM(prefix:string,floats=false,quote=false) {
  const fn='@"crate::'+prefix;
  let constants="",cases="",labels="",id=0;
  function write(ascii:string){
    const name="@io.report."+id++;
    constants+=name+' = private constant ['+ascii.length+' x i8] c"'+ascii.replaceAll('"','\\22')+'"\n';
    return '  call void @write_slice(i32 2, %slice { ptr '+name+', i64 '+ascii.length+' })\n';
  }
  function stringError(){
    if(quote)return '  %escaped = call %slice '+fn+'quoted"(%slice %reason)\n  call void @write_slice(i32 2, %slice %escaped)\n';
    return write('"')+"  call void @write_slice(i32 2, %slice %reason)\n"+write('"');
  }
  for(const code of [2,13,20,21]){
    const kind=code===2?"NotFound":code===13?"PermissionDenied":code===20?"NotADirectory":"IsADirectory";
    cases+="    i64 "+code+", label %os"+code+"\n";
    labels+="os"+code+":\n"+write('Os { code: '+code+', kind: '+kind+', message: "')+"  br label %os\n";
  }
  // Negative error codes distinguish ParseFloatError from positive
  // errno values and from ordinary text with the same Display message.
  if(floats){
    cases+="    i64 -1, label %empty\n    i64 -2, label %bad_float\n";
    labels+="empty:\n"+write("ParseFloatError { kind: Empty }")+"  br label %finish\n"+
      "bad_float:\n"+write("ParseFloatError { kind: Invalid }")+"  br label %finish\n";
  }
  const code=`
define internal void ${fn}report"(i64 %handle) {
  %ok = call i1 ${fn}is_ok"(i64 %handle)
  br i1 %ok, label %success, label %error
success:
  ret void
error:
  %result = call %io.result ${fn}checked_result"(i64 %handle, i8 2)
  %code = extractvalue %io.result %result, 1
  %reason = extractvalue %io.result %result, 2
${write("Error: ")}  switch i64 %code, label %other [
${cases}  ]
${labels}os:
  %number = trunc i64 %code to i32
  %ptr = call ptr @strerror(i32 %number)
  %len = call i64 @strlen(ptr %ptr)
  %msg = call %slice @io.slice(ptr %ptr, i64 0, i64 %len)
  call void @write_slice(i32 2, %slice %msg)
  br label %suffix
other:
  %p = extractvalue %slice %reason, 0
  %encoding = icmp eq ptr %p, @io.encoding
  br i1 %encoding, label %invalid, label %string
invalid:
${write('Error { kind: InvalidData, message: "')}  call void @write_slice(i32 2, %slice %reason)
  br label %suffix
suffix:
${write('" }')}  br label %finish
string:
${stringError()}  br label %finish
finish:
  call void @write_slice(i32 2, %slice { ptr @io.newline, i64 1 })
  call void ${fn}exit"(i32 1)
  unreachable
}
`;
  return constants+code;
}
