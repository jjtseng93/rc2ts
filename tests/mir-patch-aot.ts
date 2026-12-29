import {exercise as edit,plainPlace} from "./patch-exercise";
import {ty} from "./mir-handles";
import type {Place} from "../output/rustc_mir_transform/src/patch.inputs";
export {plainPlace};
export function exercise(place:Place<unknown>){edit(place,ty);}
if(import.meta.main)exercise(plainPlace());
