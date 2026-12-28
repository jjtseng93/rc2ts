// The top-level value and the nested enum have separate payload slots.
// Avoiding a single heterogeneous payload keeps the Vec available to
// Native as a Vec and preserves nullable record fields inside data.
export type ScalarTag={readonly kind:string,readonly data:unknown,readonly slot:string|null,readonly list:PatternVec<unknown>|null};
export type EnumRecord<T,L extends keyof T=never>={[K in keyof T]:K extends L?{readonly kind:K,readonly slot:null,readonly data:null,readonly list:T[K]}:{readonly kind:K,readonly slot:null,readonly data:T[K],readonly list:null}}[keyof T];
export function tagged<K extends string,V>(kind:K,data:V){return {kind,data,slot:null,list:null}}
export type Bind={kind:"$",slot:string,data:null,list:null};
export function bindSlot(slot:string):Bind{return {kind:"$",slot,data:null,list:null}}
export function listed<K extends string,V extends PatternVec<unknown>|Bind>(kind:K,value:V):V extends Bind?{kind:K,slot:string,data:null,list:null}:{kind:K,slot:null,data:null,list:V};
export function listed(kind:string,value:Bind|PatternVec<unknown>){
  return value instanceof PatternVec?{kind,data:null,slot:null,list:value}:{kind,data:null,slot:value.slot,list:null};
}
export type NestedRecord<T>={[K in keyof T]:{readonly kind:K,readonly value:T[K]}}[keyof T];
export function layered<K extends string,V>(kind:K,value:V){return {kind,value}}
type Layer={readonly kind:string,readonly value:ScalarTag|null};
type Pattern=Layer|Bind;
// Only the side of a binding is stored. The generated typed accessor takes
// the payload from that side at its validated depth, with no trial moves.
export class PairMatch {
    private readonly slots=new Map<string,boolean>();
    constructor(private readonly leftValue:Layer,private readonly rightValue:Layer){}
    private side(name:string):Layer{
        const right=this.slots.get(name);
        if(right===undefined)throw Error("unbound pattern "+name);
        return right?this.rightValue:this.leftValue;
    }
    protected outer<T>(name:Bind):T{return this.side(name.slot) as T}
    protected inner<T>(name:Bind):T{return this.side(name.slot).value as T}
    protected vector<T>(name:Bind):T{
        const value=this.side(name.slot).value;
        if(!value||!value.list)throw Error("expected vector");
        return value.list as T;
    }
    private test(value:Layer,p:Pattern,right:boolean):boolean{
        if("slot" in p){
            if(p.slot!=="_")this.slots.set(p.slot,right);
            return true;
        }
        if(value.kind!==p.kind)return false;
        const next=p.value;
        if(next?.kind==="$"){
            if(next.slot&&next.slot!=="_")this.slots.set(next.slot,right);
            return true;
        }
        if(next===null)return value.value===null;
        if(!value.value||value.value.kind!==next.kind)return false;
        if(next.slot===null)return value.value.data===null&&value.value.list===null;
        if(next.slot!=="_")this.slots.set(next.slot,right);
        return true;
    }
    is(...pairs:[Pattern,Pattern][]){
        for(const [l,r] of pairs){
            this.slots.clear();
            if(this.test(this.leftValue,l,false)&&this.test(this.rightValue,r,true))return true;
        }
        this.slots.clear();
        return false;
    }
}
export class PatternVec<T> {
    private readonly items:T[]=[];
    static from<T>(a:T,b:T){
        const v=new PatternVec<T>();
        v.items.push(a,b);
        return v;
    }
    append(other:PatternVec<T>){
        if(!(other instanceof PatternVec)||this===other)throw Error("same vector");
        for(const v of other.items)this.items.push(v);
        other.items.length=0;
    }
    push(v:T){this.items.push(v)}
    iter():readonly T[]{return this.items}
}
