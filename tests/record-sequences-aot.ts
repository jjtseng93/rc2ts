import {PlaceBase,ProjectionKind,type Projection,Place,PlaceWithHirId} from "../output/rustc_middle/src/hir/place";
import {Vec,type Ty,type HirId,type ty,type FieldIdx,type VariantIdx} from "../output/rustc_middle/src/hir/place.imports";

const owner={} as HirId,upvar={} as ty.UpvarId;
const initial={} as Ty<number>,inner={} as Ty<number>,field={} as Ty<number>,last={} as Ty<number>;
const projections=Vec.new<Projection<number>>();
const entry=PlaceWithHirId.new(owner,initial,PlaceBase.Local(owner),projections);
const base=entry.place.base;
if(entry.hir_id!==owner||typeof base==="number"||base.tag!==2||base.v0!==owner)throw Error("bad local");
if(PlaceBase.Upvar(upvar).v0!==upvar)throw Error("bad upvar");
console.log(Place.ty(entry.place)===initial,Place.deref_tys(entry.place).next()===null);
projections.push({kind:ProjectionKind.Deref,ty:inner});
const key=ProjectionKind.Field(2 as FieldIdx,3 as VariantIdx);
if(key.v0!==2||key.v1!==3)throw Error("bad field");
projections.push({kind:key,ty:field});
projections.push({kind:ProjectionKind.Deref,ty:last});
const place=PlaceWithHirId.new(owner,initial,PlaceBase.Rvalue,projections).place;
console.log(Place.ty(place)===last,Place.ty_before_projection(place,1)===inner);
const types=Place.deref_tys(place);
console.log(types.next()===field,types.next()===initial,types.next()===null);
let caught=false;
try{Place.ty_before_projection(place,3);}catch{caught=true;}
console.log(caught);
