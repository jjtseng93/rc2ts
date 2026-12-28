import {MirBorrowckCtxt,PrefixSet} from "../output/rustc_borrowck/src/prefixes";
import {ProjectionElem as P,type PlaceElem,type PlaceRef} from "../output/rustc_borrowck/src/prefixes.imports";

type Tag=PlaceElem["tag"];
let reads=0;
function count(){return reads;}
class Source implements PlaceRef<"test">{
  constructor(readonly tags:readonly Tag[],readonly end=tags.length){}
  last_projection():{base:Source;elem:PlaceElem}|null{
    reads++;
    return this.end===0?null:{base:new Source(this.tags,this.end-1),elem:{tag:this.tags[this.end-1]}};
  }
}
const receiver=new MirBorrowckCtxt<"test">();
const place=new Source([P.Field,P.Deref,P.Wrap,P.Index,P.Subslice,P.Downcast,P.OpaqueCast,P.ConstantIndex,P.UnwrapUnsafeBinder]);
const all=receiver.prefixes(place,PrefixSet.All);
if(count()!==0)throw Error("eager factory");
if(all.next()!==place||count()!==1)throw Error("wrong first prefix");
const second=all.next();
if(!(second instanceof Source)||second.end!==2||count()!==8)throw Error("skipped dereference");
let order="";
for(const item of all){
  if(!(item instanceof Source))throw Error("unknown source");
  order+=item.end;
}
if(all.next()!==null||count()!==10||order!=="10")throw Error("bad order");
const shallow=receiver.prefixes(place,PrefixSet.Shallow);
if(shallow.next()!==place||shallow.next()===null||shallow.next()!==null||count()!==18)throw Error("shallow");
const base=new Source([]);
const singleton=receiver.prefixes(base,PrefixSet.All);
if(singleton.next()!==base||singleton.next()!==null||count()!==19)throw Error("missing base");
const broken=receiver.prefixes(new Source([P.PhantomDeref,P.Field]),PrefixSet.All);
if(!broken.next()||count()!==20)throw Error("premature panic");
let rejected=false;
try{broken.next();}catch{rejected=true;}
if(!rejected)throw Error("missing panic");
console.log(order,reads);
