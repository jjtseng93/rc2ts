import {List,newtype_index,IndexStream} from "../src/collections";
import {VecGraph} from "../output/rustc_data_structures/src/graph/vec_graph/mod";
import {ReverseSccGraph} from "../output/rustc_borrowck/src/region_infer/reverse_sccs";
import type {RegionVid,ConstraintSccIndex as S} from "../output/rustc_borrowck/src/region_infer/@reverse_sccs";
const key=newtype_index<S>(0xffffff00);
class Membership{
  constructor(private readonly groups:readonly number[],private readonly edges:[number,number][],private size:number){}
  reverse(){
    const rows:[S,S][]=[];
    for(const [source,target] of this.edges)rows.push([key.new(target),key.new(source)]);
    return VecGraph.new(this.size,new List(rows),key,false);
  }
  scc(region:RegionVid){const g=this.groups,j=region>>>0;if(j>=g.length)throw RangeError();return key.new(g[j]);}
}
class Regions{
  constructor(private count:number){}
  universal_regions_iter(){
    let i=0;
    const n=this.count;
    return new IndexStream<RegionVid>({next(){return i<n?i++ as RegionVid:null;}});
  }
}
const membership=new Membership([1,2,1,4,3,1],[[1,0],[4,0],[2,4],[3,1],[3,2]],6);
const graph=ReverseSccGraph.compute(membership,new Regions(6));
const cursor=graph.upper_bounds(key.new(0));
console.log(cursor.next(),cursor.next(),cursor.next(),cursor.next(),cursor.next(),cursor.next(),cursor.next());
console.log([...graph.upper_bounds(key.new(1))].join(","),graph.upper_bounds(key.new(5)).next());
