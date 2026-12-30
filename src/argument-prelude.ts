import checkedSource from "./std-checked" with {type:"text"};
import strSource from "./std-str" with {type:"text"};
import memSource from "./std-mem" with {type:"text"};
import printSource from "./std-print" with {type:"text"};
import writeSource from "./std-write" with {type:"text"};
import argsSource from "./std-args" with {type:"text"};
import fileSource from "./std-file" with {type:"text"};
import utf8Source from "./std-file-bytes" with {type:"text"};
import linesSource from "./std-lines" with {type:"text"};
import resultSource from "./std-result" with {type:"text"};
import readerSource from "./std-reader" with {type:"text"};
import dequeSource from "./std-deque" with {type:"text"};
import debugSource from "./std-debug" with {type:"text"};
import pathSource from "./std-path" with {type:"text"};
import bytesSource from "./std-bytes" with {type:"text"};
import assertSource from "./std-assert" with {type:"text"};
import allocSource from "./std-alloc" with {type:"text"};
import whitespaceSource from "./std-whitespace" with {type:"text"};
import fixedSource from "./std-fixed" with {type:"text"};
import parseFloatSource from "./std-parse-float" with {type:"text"};
import displaySource from "./display-float" with {type:"text"};

// Only the native library body is exempt from the caller similarity gate.
export const checkedPrelude=String(checkedSource).replace(/^export /gm,"").trim();
export const argumentPrelude=String(argsSource).replace("export default $std;","").trim();

export const strPrelude=String(strSource).replace("export default $str;","").trim();
const embedded=(text:string)=>String(text).replace(/^export /gm,"").trim();
export const debugPrelude=embedded(debugSource);
const fileLibrary=embedded(utf8Source)+"\n"+embedded(fileSource).replace(/^import .*\n/gm,"");
export const filePrelude=debugPrelude+"\n"+fileLibrary;
// A module using only slices, local files or process exit needs no second
// env.args closure. The full CLI prelude and this subset are both exact
// extracts of the native library, with no changes to user imports.
export const ioPrelude=fileLibrary.replace(/    env: \{[\s\S]*?    process: \{exit/,"    process: {exit");
export const linesPrelude=embedded(linesSource);
export const resultPrelude=embedded(resultSource).replace(/^import .*\n/,"");
export const readerPrelude=embedded(readerSource).replace(/^import .* from "\.\/std-[^"]+";\n/gm,"");
export const dequePrelude=embedded(dequeSource);
export const pathPrelude=embedded(pathSource).replace(/^import .* from "\.\/std-[^"]+";\n/gm,"");
export const bytesPrelude=embedded(bytesSource).replace(/^import .*\n/,"");
export const assertPrelude=embedded(assertSource);
export const allocPrelude=embedded(allocSource).replace(/^import .*\n/,"");
export const whitespacePrelude=embedded(whitespaceSource);
export const floatPrelude=embedded(fixedSource)+"\n"+String(displaySource).replace("export default function","function").trim();
export const parseFloatPrelude=embedded(parseFloatSource).replace(/^import .*\n/,"").trim();
export function withoutNativeLibrary(ts:string){
  for(const body of [argumentPrelude,strPrelude,memPrelude,printPrelude,checkedPrelude,
    writePrelude,filePrelude,ioPrelude,linesPrelude,resultPrelude,readerPrelude,whitespacePrelude,dequePrelude,debugPrelude,pathPrelude,
    bytesPrelude,assertPrelude,allocPrelude,floatPrelude,parseFloatPrelude])ts=ts.replace(body,"");
  return ts;
}

export function argumentCall(type:string,index:string,fallback:string){
  const access=type==="&str"||type==="str"?"as_deref()":'and_then(s => s.parse("'+type+'").ok())';
  return "$std.env.args().nth("+index+")."+access+".unwrap_or("+fallback+")";
}
export const printPrelude=embedded(printSource);
export const writePrelude=embedded(writeSource).replace(/^import .* from "\.\/std-print";\n/m,"");
export const memPrelude=String(memSource).replace("export {};","").trim();
