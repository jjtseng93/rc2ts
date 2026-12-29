import {existsSync,realpathSync} from "node:fs";
import {dirname,join,resolve,sep} from "node:path";
import {mappedFile} from "./mapped-file";

export class PackageLibrary {
  constructor(readonly name:string,readonly file:string,readonly manifest:string,readonly source:string){}
}
export type LibraryLoader=(file:string,crate:string)=>PackageLibrary|undefined;

const utf8 = new TextDecoder("utf-8", {fatal:true});
// Validate the entire source before lexing, including bytes in skipped comments.
export function decodeSource(bytes: Uint8Array) {
  try { return utf8.decode(bytes); }
  catch (error) {
    if (error instanceof TypeError) throw new SyntaxError("invalid UTF-8");
    throw error;
  }
}

function inside(root:string,path:string){
  return path.startsWith(root.endsWith(sep)?root:root+sep);
}

// Package discovery is a host service. The compiler requests only crates
// named by the source. Never run a build script or search parent packages.
export function packageLibrary(input:string,name:string){
  if(!input||input==="-"||!input.endsWith(".rs"))return;
  const file=resolve(input),root=dirname(dirname(file)),manifest=join(root,"Cargo.toml");
  if(!existsSync(manifest))return;
  const base=realpathSync(root);
  if(!inside(base,realpathSync(manifest)))return;
  const spec=Bun.TOML.parse(decodeSource(mappedFile(manifest))) as {
    package?:{name?:string;autobins?:boolean;autolib?:boolean};
    lib?:{name?:string;path?:string};bin?:{path?:string}[];
  };
  if(!spec.package||name!==(spec.lib?.name??spec.package.name?.replaceAll("-","_")))return;
  if(!spec.lib&&spec.package.autolib===false)return;
  if(!(spec.package.autobins!==false&&file===join(root,"src/main.rs"))&&
     !spec.bin?.some(bin=>bin.path&&resolve(root,bin.path)===file))return;
  const lib=resolve(root,spec.lib?.path??"src/lib.rs");
  if(!lib.endsWith(".rs")||file===lib||!inside(root,lib)||!existsSync(lib))return;
  const actual=realpathSync(lib);
  if(!inside(base,actual)||actual===realpathSync(file))return;
  return new PackageLibrary(name,lib,manifest,decodeSource(mappedFile(actual)));
}
