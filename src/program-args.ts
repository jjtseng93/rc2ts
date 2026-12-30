import type {LibraryLoader} from "./package-library";
import type {ModuleLoader} from "./tool-modules";
import type {Groups} from "./source-groups";
import {Dispatch} from "./vtable";

export class FileCall { constructor(readonly inputs:string[],readonly output:string){} }

// Target program runtime. Never inspect the compiler's own argv here.
// The compiler uses scalar signatures for these borrowed/parsed results,
// so no intermediate String, Option or Result crosses an ABI boundary.
export class ArgumentReader {
  constructor(readonly symbol:string,readonly result:string){}
  llvm(){
    const string=this.result==="&str",unsigned=this.result==="u32";
    const ty=string?"%slice":"i32";
    // The pointer is valid until process exit. Count bytes, not code points.
    const start='define internal '+ty+' @"crate::'+this.symbol+'"(i64 %index, '+ty+' %fallback) {\n'+`entry:
  %argc = load i64, ptr @args.count
  %exists = icmp ult i64 %index, %argc
  br i1 %exists, label %read, label %missing
missing:
  ret ${ty} %fallback
read:
  %argv = load ptr, ptr @args.base
  %slot = getelementptr ptr, ptr %argv, i64 %index
  %text = load ptr, ptr %slot
`;
    if(string)return start+`  br label %scan
scan:
  %len = phi i64 [ 0, %read ], [ %next, %scan ]
  %p = getelementptr i8, ptr %text, i64 %len
  %byte = load i8, ptr %p
  %next = add i64 %len, 1
  %end = icmp eq i8 %byte, 0
  br i1 %end, label %done, label %scan
done:
  %base = insertvalue %slice poison, ptr %text, 0
  %slice = insertvalue %slice %base, i64 %len, 1
  ret %slice %slice
}
`;
    // Limit after every digit, so even arbitrarily long inputs never
    // overflow i64. Unlike strtol, Rust rejects whitespace and trailing junk.
    return start+`  %first = load i8, ptr %text
  %plus = icmp eq i8 %first, 43
  %minus = icmp eq i8 %first, 45
  %sign = or i1 %plus, ${unsigned?"false":"%minus"}
  %skip = zext i1 %sign to i64
  %limit = select i1 %minus, i64 2147483648, i64 ${unsigned?"4294967295":"2147483647"}
  br label %scan
scan:
  %pos = phi i64 [ %skip, %read ], [ %next, %accumulate ]
  %acc = phi i64 [ 0, %read ], [ %value, %accumulate ]
  %p = getelementptr i8, ptr %text, i64 %pos
  %byte = load i8, ptr %p
  %digit = sub i8 %byte, 48
  %valid = icmp ult i8 %digit, 10
  br i1 %valid, label %accumulate, label %finish
accumulate:
  %n = zext i8 %digit to i64
  %ten = mul i64 %acc, 10
  %value = add i64 %ten, %n
  %next = add i64 %pos, 1
  %fits = icmp ule i64 %value, %limit
  br i1 %fits, label %scan, label %missing
finish:
  %end = icmp eq i8 %byte, 0
  %any = icmp ne i64 %pos, %skip
  %ok = and i1 %end, %any
  %neg = sub i64 0, %acc
  %signed = select i1 %minus, i64 %neg, i64 %acc
  %bits = trunc i64 %signed to i32
  %result = select i1 %ok, i32 %bits, i32 %fallback
  ret i32 %result
}
`;
  }
}

function method(g:Groups,row:string[],at:number,name:string){
  if(row[at]!=="."||row[at+1]!==name||!row[at+2]?.startsWith("("))
    throw SyntaxError("unsupported std::env::args chain, expected ."+name+"(...)");
  return g.body(row[at+2]);
}

// Lower only the supported, fully qualified iterator operations. Balanced
// token groups keep literals, comments and nested arguments out of matching.
export class ProgramRuntime extends Dispatch {
  readers=new Map<string,ArgumentReader>();
  readonly fileCalls=new Map<string,FileCall>();
  readonly fileFeatures=new Set<string>();
  readonly byteLiterals:string[]=[];
  filePrefix="";
  readonly fileRecords=new Map<string,string[]>();
  readonly fileDependencies:string[]=[];
  loadLibrary?:LibraryLoader;
  loadModules?:ModuleLoader;
  fileLowercase=false;
  targetOS:string=process.platform;
  targetArch:string=process.arch;
  resolveArgumentCalls(g:Groups,source:string){
    let prefix="__rust_arg_";
    while(source.includes(prefix))prefix+="_";
    for(const row of g.nodes.values()){
      for(let i=0;i<row.length;i++){
        if(row[i]!=="std"||row[i-1]==="::"||row[i+1]!=="::"||row[i+2]!=="env"||
           row[i+3]!=="::"||row[i+4]!=="args"||!row[i+5]?.startsWith("("))continue;
        if(g.body(row[i+5]).length)throw SyntaxError("E0061 args takes no arguments");
        const index=method(g,row,i+6,"nth");
        let result="&str";
        if(row[i+10]==="as_deref"){
          if(method(g,row,i+9,"as_deref").length)throw SyntaxError("E0061 as_deref");
        }else{
          const parse=method(g,row,i+9,"and_then");
          const ty=String(parse.at(8));
          if(parse.length!==14||parse[0]!=="|"||parse[2]!=="|"||parse[1]!==parse[3]||
             parse[4]!=="."||parse[5]!=="parse"||parse[6]!=="::"||parse[7]!=="<"||
             (ty!=="i32"&&ty!=="u32")||parse[9]!==">"||!parse[10].startsWith("(")||
             g.body(parse[10]).length||method(g,parse,11,"ok").length)
            throw SyntaxError("expected |value| value.parse::<i32 or u32>().ok()");
          result=ty;
        }
        const fallback=method(g,row,i+12,"unwrap_or");
        if(!index.length||!fallback.length||index.includes(",")||fallback.includes(","))throw SyntaxError("E0061 argument reader");
        const name=prefix+(result==="&str"?"str":result);
        if(!this.readers.has(name))this.readers.set(name,new ArgumentReader(name,result));
        const args:string[]=[];
        for(const token of index)args.push(String(token));
        args.push(",");
        for(const token of fallback)args.push(String(token));
        row.splice(i,15,String(name),String(g.add("(",args)));
      }
    }
  }
  entry(){
    if(!this.readers.size&&!this.filePrefix)return "define i32 @main() {";
    let code="@args.count = internal global i64 0\n@args.base = internal global ptr null\n";
    for(const reader of this.readers.values())code+=reader.llvm();
    return code+`define i32 @main(i32 %argc, ptr %argv) {
  %count = zext i32 %argc to i64
  store i64 %count, ptr @args.count
  store ptr %argv, ptr @args.base`;
  }
}
