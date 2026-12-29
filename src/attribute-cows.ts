// Fields is the generated JS record constructor and Clone expansion.
// The original query, mutations and branch order stay in the caller.
export function cowRuntime(keys:string[],labels:[number,string][]){
  const copy=new Map([
    ["flags",'this.flags.clone()'],
    ["inline",'typeof this.inline==="number"?this.inline:InlineAttr.Force({attr_span:this.inline.v0.attr_span,reason:this.inline.v0.reason})'],
    ["foreign_item_symbol_alias",'alias?[alias[0],alias[1],alias[2]]:null'],
    ["target_features",'this.target_features.map(t=>({name:t.name,kind:t.kind}))'],
    ["sanitizers",'this.sanitizers.clone()']
  ]);
  return `
export type Vec<T>=T[]
export type u8=number
export type u16=number
export type bool=boolean
export type Option<T>=T|null
export const None=null
export function Some<T>(v:T){return v}
export interface TyCtxt{codegen_fn_attrs(def_id:DefId):CodegenFnAttrs}
type Inst={tag:"Item"|"Intrinsic"|"LlvmIntrinsic"}|{tag:"Virtual",index:number}|{tag:"Shim",shim:Shim}
export type InstanceKind=Inst&{def_id():DefId}
export const InstanceKind={Item:"Item",Shim:"Shim"} as const
export const ShimKind={Reify:"Reify",ClosureOnce:"ClosureOnce"} as const
type Shim=
    |{tag:"Reify",reason:Option<ReifyReason>}
    |{tag:"ClosureOnce",call_once:DefId,closure:DefId,track_caller:bool}
    |{tag:"VTable"|"ThreadLocal"}
    |{tag:"ConstructCoroutineInClosure",coroutine_closure_def_id:DefId,receiver_by_ref:bool}
    |{tag:"FutureDropPoll",ty:Ty,poll:Ty}
    |{tag:"DropGlue",ty:Option<Ty>}
    |{tag:"Clone"|"FnAddrAsPtr"|"FnPtrFromPtr"|"FnStaticInstance"|"FnStaticAsPtr"|"AsyncDropGlueCtor"|"AsyncDropGlue"|"FnPtr",ty:Ty}

export class Cow<T extends CodegenFnAttrs>{
    private readonly owned:CodegenFnAttrs[]=[]
    private constructor(private readonly borrowed:CodegenFnAttrs){}
    static Borrowed(v:CodegenFnAttrs){return new Cow<CodegenFnAttrs>(v)}
    get flags(){return this.as_ref().flags}
    get symbol_name(){return this.as_ref().symbol_name}
    as_ref(){return this.owned[0]??this.borrowed}
    is_owned(){return this.owned.length>0}
    to_mut(){
        if(!this.owned.length){
            this.owned.push(this.borrowed.clone())
        }
        return this.owned[0]!
    }
}
type Input=Pick<CodegenFnAttrs,${keys.map(k=>JSON.stringify(k)).join("|")}>
export class Fields{
${keys.map(k=>'    '+k+':Input["'+k+'"]').join("\n")}
    constructor(v:Input){
${keys.map(k=>"        this."+k+"=v."+k).join("\n")}
    }
    protected cloned():Input{
        const alias=this.foreign_item_symbol_alias
        return {
${keys.map(k=>"            "+k+":"+(copy.get(k)??"this."+k)+",").join("\n")}
        }
    }
}

const bitsByIndex:number[]=${JSON.stringify(labels.map(([v])=>v))}
const labels:string[]=${JSON.stringify(labels.map(([,k])=>k))}
class Formatter{
    text=""
    write_str(text:string){this.text+=text;return Ok(undefined)}
}
export class Flags{
    constructor(private mask:number){
        if(!Number.isInteger(mask)||mask<0||mask>0xffffffff)throw RangeError("expected u32")
    }
    bits(){return this.mask}
    contains(flag:number){return ((this.mask&flag)>>>0)===flag}
    insert(flag:number){this.mask=(this.mask|flag)>>>0}
    remove(flag:number){this.mask=(this.mask&~flag)>>>0}
    debug_fmt(f:fmt.Formatter):fmt.Result{
        let first=true,bits=this.mask
        for(let i=0;i<labels.length;i++){
            const value=bitsByIndex.at(i)!,name=labels.at(i)!
            if(!(value&bits))continue
            if(!first){
                const sep=f.write_str(" | ")
                if(!sep.ok)return sep
            }
            first=false
            const r=f.write_str(name)
            if(!r.ok)return r
            bits=(bits&~value)>>>0
        }
        if(bits){
            if(!first){
                const sep=f.write_str(" | ")
                if(!sep.ok)return sep
            }
            const prefix=f.write_str("0x")
            if(!prefix.ok)return prefix
            return f.write_str(bits.toString(16))
        }
        return Ok(undefined)
    }
    debug(){
        const f=new Formatter()
        this.debug_fmt(f)
        return f.text
    }
}
`;
}
