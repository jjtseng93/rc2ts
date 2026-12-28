// Keep the executable methods with the shared mutable MIR declaration graph.
// The graph includes the original methods and all imports in its raw score.
import type {RecordScope} from "./record-index";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {shape,requireShape} from "./record-repetitions";
import {need} from "./traversal-model";

export function placeExtensions(s:RecordScope){
  const statements=s.child("statement");
  need(statements,"missing place operations");
  const op=statements;
  signature(s.find(["TyCtxt"])?.owner,"place_elems:pub mk_place_elems(PlaceElem<'tcx>),");
  function methods(owner:string,expected:Record<string,string>){
    const rows=op.source().implementations.filter(d=>shape(d.row.slice(d.start,d.row.indexOf("{")),
      "impl<'tcx> @owner<'tcx>",{owner}));
    need(rows.length===1,"unambiguous implementation of "+owner);
    const impl=rows[0],open=impl.row.indexOf("{");
    const items=[...members(impl.row,open)],code=[impl.row.slice(impl.start,open+1).join(" ")];
    for(const [method,syntax] of Object.entries(expected)){
      const selected=items.filter(d=>d.vis==="pub"&&d.row[d.start]==="fn"&&d.row[d.start+1]===method);
      need(selected.length===1,"missing "+owner+"::"+method);
      const row=selected[0].row.slice(selected[0].start);
      requireShape(row,syntax,{});
      code.push("pub "+row.join(" "));
    }
    return code.join("\n")+"}";
  }
  const from=op.source().implementations.find(d=>shape(d.row.slice(d.start,d.row.indexOf("{")),"impl From<Local> for Place<'_>"));
  need(from,"missing local conversion");
  requireShape(from.row.slice(from.start),"impl From<Local> for Place<'_>{#[inline]fn from(local:Local)->Self{Place{local,projection:List::empty()}}}",{});
  const source=[
    methods("Place",{
      as_ref:"fn as_ref(&self)->PlaceRef<'tcx>{PlaceRef{local:self.local,projection:self.projection}}",
      project_deeper:`fn project_deeper(self,more_projections:&[PlaceElem<'tcx>],tcx:TyCtxt<'tcx>)->Self{
        if more_projections.is_empty(){return self;}self.as_ref().project_deeper(more_projections,tcx)
      }`
    }),
    from.row.slice(from.start).join(" "),
    methods("PlaceRef",{project_deeper:`fn project_deeper(self,more_projections:&[PlaceElem<'tcx>],tcx:TyCtxt<'tcx>,)->Place<'tcx>{
      let mut v:Vec<PlaceElem<'tcx>>;
      let new_projections=if self.projection.is_empty(){more_projections}else{
        v=Vec::with_capacity(self.projection.len()+more_projections.len());v.extend(self.projection);
        v.extend(more_projections);&v
      };
      Place{local:self.local,projection:tcx.mk_place_elems(new_projections)}
    }`})
  ];
  const code=`export type PlaceInterner<tcx>={mk_place_elems(elems:readonly PlaceElem<tcx>[]):readonly PlaceElem<tcx>[]};
const empty:readonly never[]=[];
export const Place=class Place<tcx>{
    static set<T>(a:{local:Local,projection:readonly PlaceElem<T>[]},b:Place<T>){a.local=b.local;a.projection=b.projection;}
    constructor(public local:Local,public projection:readonly PlaceElem<tcx>[]){}
    as_ref(){
        const self=this;
        return new PlaceRef(self.local,self.projection);
    }
    project_deeper(more_projections:readonly PlaceElem<tcx>[],tcx:PlaceInterner<tcx>){
        const self=this;
        if(!more_projections.length)return self;
        return self.as_ref().project_deeper(more_projections,tcx);
    }
    static from<tcx>(local:Local){
        return new Place<tcx>(local,empty);
    }
};
const PlaceRef=class PlaceRef<tcx>{
    constructor(public local:Local,public projection:readonly PlaceElem<tcx>[]){}
    project_deeper(more_projections:readonly PlaceElem<tcx>[],tcx:PlaceInterner<tcx>):InstanceType<typeof Place<tcx>>{
        const self=this;
        let v:Vec<PlaceElem<tcx>>;
        let new_projections=!self.projection.length?more_projections:(()=>{
            v=Vec.with_capacity(self.projection.length+more_projections.length);
            v.extend(self.projection);
            v.extend(more_projections);
            return v.iter();
        })();
        return new Place(self.local,tcx.mk_place_elems(new_projections));
    }
};`;
  return {source:source.join("\n"),code};
}
