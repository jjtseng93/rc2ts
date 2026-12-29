// Encode a repeated method body once. Each witness supplies a typed
// trait slot. Keep borrowed Hash operands in separate closure fields so
// an invocation never merges the receiver layouts of unrelated DefIds,
// symbols, etc. The primitive slots use the standard library representation.
export type Slot={name:string;ty:string};
function repr(t:string){
  if(t==="Bytes")return "Uint8Array";
  if(/^[ui](?:size|64|128)$/.test(t))return "number|bigint";
  return /^[ui]\d+$/.test(t)?"number":t;
}
function trait(name:string,slots:Slot[],span:string){
  return `type ${name}Types = {
${slots.map(({name,ty})=>`    ${name}:n.${ty}`).join("\n")}
}
export interface ${name}<E>{
${span}${slots.map(({name,ty})=>`    ${name}(self:E,v:${repr(ty)}):void`).join("\n")}
}`;
}
export function hashSlots(emit:Slot[],span:Slot[]){
  const ints=emit.filter(s=>s.ty!=="Bytes");
  const tags=[...emit,...span].map(s=>s.ty);
  return `import { StableHasher, hashInteger } from "@rc2ts/hasher";
export { StableHasher };
type Self={readonly _0:StableHasher};
export const None=null;
interface Hashable{hash(h:StableHasher):void}
export interface Span extends Hashable{with_parent(v:null):Span}
export enum n{${tags.join(", ")}}
${span.map(({ty})=>`export interface ${ty} extends Hashable{}\nexport const ${ty}=n.${ty};`).join("\n")}
${trait("Encoder",emit,"")}
${trait("SpanEncoder",span,"    encode_span(self:E,span:Span):void\n")}

export class Hash {
    private static integer(k:n,v:bigint|number){return new Hash(k,v,null)}
${span.map(({ty})=>`    private on${ty}:((h:StableHasher)=>void)|null=null;`).join("\n")}
    private constructor(private kind:n|null,private num:bigint|number,private bytes:Uint8Array|null){}
    hash(h:StableHasher){
        if(this.bytes){h.write_usize(this.bytes.length);h.write(this.bytes);return;}
${span.map(({ty})=>`        if(this.on${ty}){this.on${ty}(h);return;}`).join("\n")}
        switch(this.kind){
${ints.map(({ty})=>`            case n.${ty}: return hashInteger(h,this.num,${ty.endsWith("size")?"64":ty.slice(1)},${ty[0]==="i"},${ty==="isize"});`).join("\n")}
            default:throw Error("invalid hash witness");
        }
    }
    static methods(call:(self:Self,value:Hash)=>void){
        return {
            emit(tags:EncoderTypes):Encoder<Self>{
                return {
${emit.map(({name,ty})=>`                    ${name}(self:Self,v:${repr(ty)}){call(self,${ty==="Bytes"?`new Hash(tags.${name},0,v)`:`Hash.integer(tags.${name},v)`});},`).join("\n")}
                };
            },
            span(_tags:SpanEncoderTypes):Omit<SpanEncoder<Self>,"encode_span">{
                return {
${span.map(({name,ty})=>`                    ${name}(self:Self,v:${ty}){
                        const arg=new Hash(null,0,null);
                        arg.on${ty}=h=>v.hash(h);
                        call(self,arg);
                    },`).join("\n")}
                };
            }
        };
    }
}
`;
}
