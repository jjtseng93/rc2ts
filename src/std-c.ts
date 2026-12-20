// Read-only byte strings and the argv vector passed to a C entry point.
// A pointer is never exposed as a numeric JS address.
export type $const<T> = T extends number ? Buffer : readonly T[];
// Only a round trip from usize back to usize. This brand gives an integer
// address a distinct TS type without granting access to native memory.
declare const address:unique symbol;
export type $mut<T> = number & { readonly [address]:T };
export function b(text:string):Buffer { return Buffer.from(text,"latin1"); }

export function index<T>(values:readonly T[],at:number):T {
  if(!Number.isSafeInteger(at)||at<0||at>=values.length)throw RangeError("index out of bounds");
  return values[at];
}

export const intrinsics:{abort_immediate():never}={
  abort_immediate(){return process.abort();}
};

export function cast(n:number,to:"u8"|"i8"|"u16"|"i16"|"u32"|"i32"):number{
  switch(to){
    case "u8":return n&255;
    case "i8":return n<<24>>24;
    case "u16":return n&65535;
    case "i16":return n<<16>>16;
    case "u32":return n>>>0;
    case "i32":return n|0;
  }
}

function cString(data:Buffer){
  const end=Uint8Array.prototype.indexOf.call(data,0);
  if(end<0)throw RangeError("unterminated C string");
  return data.toString("utf8",0,end);
}

export const libc={
  start(main:(argc:number,argv:readonly Buffer[])=>number){
    const args=Array.from(Bun.argv,String);
    const argv:Buffer[]=[];
    for(let i=1;i<args.length;i++)argv.push(Buffer.from(args[i]+"\0"));
    const status=main(argv.length,argv);
    if(status!==0)process.exit(status);
  },
  // Callers check the format and arity before emitting any calls. Write a
  // complete line at once so Bun never treats '%' in the text as formatting.
  printf(format:Buffer,...args:number[]):number{
    let i=0;
    const text=cString(format).replace(/%(?:l?d|%)/g,code=>{
      if(code==="%%")return "%";
      const value=args[i++];
      if(!Number.isSafeInteger(value))throw RangeError("invalid decimal printf argument");
      return String(code==="%d"?value|0:value);
    });
    if(text.endsWith("\n"))console.log(text.slice(0,-1));
    else Bun.write(Bun.stdout,text);
    return Buffer.byteLength(text);
  },
  exit(status:number):never{return process.exit(status);}
};
