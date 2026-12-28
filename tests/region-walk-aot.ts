import {IndexValues,List,newtype_index,IndexStream} from "../src/collections";
import {VecGraph} from "../output/rustc_data_structures/src/graph/vec_graph/mod";
import {ReverseSccGraph} from "../output/rustc_borrowck/src/region_infer/reverse_sccs";
import {apply_member_constraints} from "../output/rustc_borrowck/src/region_infer/opaque_types/member_constraints";
import type {Context,RegionVid as R,ConstraintSccIndex as S,RegionCtxt,Ty,Region,DefiningUse}
  from "../output/rustc_borrowck/src/region_infer/opaque_types/@member_constraints";
import {TypeFlags} from "../output/rustc_type_ir/src/flags.bits.TypeFlags";
import {Variance} from "../output/rustc_type_ir/src/lib.Variance.enum";
import type {TypeVisitor} from "../output/rustc_type_ir/src/visit.visitor";
const key=newtype_index<S>(0xffffff00),vid=newtype_index<R>(0xffffff00);
class Membership{
  readonly groups=[0,1,2,8,3,4,5,6,7];
  readonly edges:S[][]=[[],[],[],[key.new(0)],[key.new(3)],[key.new(1)],[key.new(2)],[],[key.new(3)]];
  reverse(){
    const rows:[S,S][]=[];
    for(let i=0;i<this.edges.length;i++)for(const j of this.edges[i])rows.push([j,key.new(i)]);
    return VecGraph.new(this.edges.length,new List(rows),key,false);
  }
  scc(region:R){return key.new(this.groups.at(region)!);}
  all_sccs(){return this.groups.map((_,i)=>key.new(i));}
  successors(s:S){return this.edges.at(s)!;}
  universal_regions_iter(){
    let i=0;
    return new IndexStream<R>({next(){return i<4?vid.new(i++):null;}});
  }
}
const membership=new Membership(),graph=ReverseSccGraph.compute(membership,membership);
class Values{
  readonly rows:R[][]=[[vid.new(0)],[vid.new(1)],[vid.new(2)],[],[],[],[],[],[vid.new(3)]];
  readonly log:string[]=[];
  universal_regions_outlived_by(s:S){return new IndexValues(this.rows.at(s)!).iter();}
  add_region(to:S,from:S){
    this.log.push(to+"<-"+from);
    const row=this.rows.at(to)!,n=row.length;
    for(const v of this.rows.at(from)!)if(!row.includes(v))row.push(v);
    return row.length!==n;
  }
}
type V=TypeVisitor<Context<void>>;
class Lifetime implements Region<void>{
  constructor(private id:number){}
  kind(){return this.id<0?{tag:1 as const,node:null}:{tag:4 as const,node:vid.new(this.id)};}
  visit_with(v:V){v.visit_region(this);}
}
const def_id={krate:0,index:1};
class Node implements Ty<void>{
  constructor(private tag:"Closure"|"Alias"|"Tuple",private children:Lifetime[],private mask:number=TypeFlags.HAS_FREE_REGIONS){}
  visit_with(v:V){v.visit_ty(this);}
  super_visit_with(v:V){for(const child of this.children)child.visit_with(v);}
  kind(){
    const tag=this.tag,children=this.children,args={iter(){return children;}};
    return {tag,def_id,args,kind:{tag:"Opaque" as const,def_id}};
  }
  flags(){return this.mask;}
}
function record(ty:Node,choices:number[]):DefiningUse<void>{
  return {arg_regions:new IndexValues(choices.map(v=>vid.new(v))),hidden_type:{ty}};
}
const nodes=[
  record(new Node("Tuple",[new Lifetime(4),new Lifetime(-1)]),[2,1,3,0]),
  record(new Node("Tuple",[new Lifetime(5)]),[3,1]),
  record(new Node("Closure",[new Lifetime(4),new Lifetime(6)]),[0,2]),
  record(new Node("Alias",[new Lifetime(5),new Lifetime(7)]),[2]),
  record(new Node("Tuple",[new Lifetime(4)],0),[1]),
  record(new Node("Tuple",[new Lifetime(8)]),[1]),
];
const variances=[Variance.Bivariant,Variance.Invariant];
function run(root:boolean){
  const values=new Values(),levels=[1,2,3,2];
  const rcx:RegionCtxt<void>={
    constraint_sccs:membership,scc_values:values,rev_scc_graph:graph,
    infcx:{tcx:{generics_of(){return {parent_count:1};},opt_alias_variances(){return variances;}}},
    max_placeholder_universe_reached(s){return {is_root(){return s!==7&&root;}};},
    representative(v){return {rvid(){return v;}};},
    universal_region_relations:{outlives(a,b){return levels.at(a)!>=levels.at(b)!;}},
  };
  apply_member_constraints(rcx,nodes);
  console.log(values.log.join(","));
}
run(true);
run(false);
