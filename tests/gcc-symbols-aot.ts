import {CanonAbi} from "../output/rustc_abi/src/canon_abi";
import {runDeclarations} from "./gcc-objects";
import {Builder,Item} from "./gcc-attrs-aot";
export {Abi,Section,Unit} from "./gcc-objects";
export function run(){return runDeclarations(new Builder(CanonAbi.C),new Item(1,"\x01資料🦀"));}
if(import.meta.main)console.log(run());
