import {bind,inside,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {parts} from "./fragment";
import {hashTestInputs,integerCases} from "./hash-test-inputs";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function number(t:Row,wide=false){
  if(wide&&t.join(" ")==="u64 :: MAX")return "u64.MAX";
  need(t.length===1&&/^(?:0x[0-9a-fA-F](?:_?[0-9a-fA-F])*|[0-9](?:_?[0-9])*)$/.test(t[0]),"integer literal");
  const v=BigInt(t[0].replaceAll("_",""));
  need(v>=0n&&v<=BigInt(wide?0xffffffffffffffffn:Number.MAX_SAFE_INTEGER),"index or word bound");
  const text=/^0[_0-9]/.test(t[0])?v.toString():t[0];
  return v>BigInt(Number.MAX_SAFE_INTEGER)?text+"n":text;
}

function literal(t:Row,fields:string[]=[]){
  const value=stringToken(t[0]);
  need(t.length===1&&value!==undefined&&JSON.stringify(value)===t[0],"plain literal");
  if(fields.length)need(JSON.stringify(value.match(/[{}]|[^{}]+/g)?.filter(s=>s==="{"||s==="}"))===
    JSON.stringify(fields.flatMap(()=>["{","}"]))&&fields.every(f=>value.includes("{"+f+"}")),"assert fields");
  return t[0];
}

function integerPermutation(t:Row){
  const a=read(t,`macro_rules! @macro {
        ($@param: ty) => {{
            struct @record {
                a: $@param,
                b: $@param,
            }
            impl StableHash for @record {
                fn stable_hash<Hcx: StableHashCtxt>(
                    &self,
                    hcx: &mut Hcx,
                    hasher: &mut StableHasher,
                ) {
                    self.a.stable_hash(hcx, hasher);
                    self.b.stable_hash(hcx, hasher);
                }
            }
            #[allow(overflowing_literals)]
            let mut item = @record { a: @@lhs, b: @@rhs };
            let hash_a = hash(&item);
            std::mem::swap(&mut item.a, &mut item.b);
            let hash_b = hash(&item);
            assert_ne!(
                hash_a,
                hash_b,
                @@msg,
                stringify!($@param)
            );
        }};
    } @@@calls`);
  const k=a.macro[0],record=a.record[0];
  distinct([k,record,"hash","Int","ty","StableHashCtxt","StableHasher","item","assert_ne","stringify",...integerCases]);
  const calls=parts(a.calls,";").map(call=>{
    const ty=read(call,"@macro!(@integer)",{macro:a.macro}).integer[0];
    need(integerCases.includes(ty),"supported signed or unsigned word");
    return "    "+k+"("+ty+")";
  });
  need(a.calls.at(-1)===";","macro test terminator");
  return `    function ${k}(ty:Int){
        class ${record}{
            constructor(public a:Int,public b:Int){}
            stable_hash<Hcx extends StableHashCtxt>(hcx:Hcx,hasher:StableHasher){
                this.a.stable_hash(hcx,hasher)
                this.b.stable_hash(hcx,hasher)
            }
        }
        const item=new ${record}(ty.cast(${number(a.lhs,true)}),ty.cast(${number(a.rhs,true)}))
        const hash_a=hash(item)
        ;[item.a,item.b]=[item.b,item.a]
        const hash_b=hash(item)
        assert_ne(hash_a,hash_b,${literal(a.msg,[""])},stringify(ty))
    }
${calls.join("\n")}`;
}

function pairPermutation(t:Row){
  const a=read(t,`fn @check(a: u64, b: u64) {
        let hash_a = hash(&(a as isize, b as isize));
        let hash_b = hash(&(b as isize, a as isize));
        assert_ne!(
            hash_a, hash_b,
            @@msg,
        );
    } @@@calls`);
  const check=a.check[0];
  distinct([check,"hash","isize","pair","u64","assert_ne"]);
  const calls=parts(a.calls,";").map(call=>{
    const args=inside(read(call,"@check@@args",{check:a.check}).args,"(");
    const values=parts(args);
    need(values.length===2,"integer pair");
    return "    "+check+"("+values.map(v=>number(v,true)).join(",")+")";
  });
  need(a.calls.at(-1)===";","pair test terminator");
  return `    function ${check}(a:u64,b:u64){
        const hash_a=hash(pair(isize(a),isize(b)))
        const hash_b=hash(pair(isize(b),isize(a)))
        assert_ne(hash_a,hash_b,${literal(a.msg,["a","b"])},a,b)
    }
${calls.join("\n")}`;
}

function example(t:Row){
  if(t[0]==="macro_rules")return integerPermutation(t);
  if(t[0]==="fn")return pairPermutation(t);
  {
    const a=bind(t,`use rustc_index::bit_set::DenseBitSet;
    let a: DenseBitSet<usize> = DenseBitSet::new_empty(@@x);
    let b: DenseBitSet<usize> = DenseBitSet::new_empty(@@y);
    assert_ne!(a, b);
    assert_ne!(hash(&a), hash(&b));`);
    if(a)return `    const a:DenseBitSet<usize>=DenseBitSet.new_empty(${number(a.x)})
    const b:DenseBitSet<usize>=DenseBitSet.new_empty(${number(a.y)})
    assert_ne(a,b)
    assert_ne(hash(a),hash(b))`;
  }
  {
    const a=bind(t,`use rustc_index::bit_set::BitMatrix;
    let a: BitMatrix<usize, usize> = BitMatrix::new(@@x, @@y);
    let b: BitMatrix<usize, usize> = BitMatrix::new(@@z, @@w);
    assert_ne!(a, b);
    assert_ne!(hash(&a), hash(&b));`);
    if(a)return `    const a:BitMatrix<usize,usize>=BitMatrix.new(${number(a.x)},${number(a.y)})
    const b:BitMatrix<usize,usize>=BitMatrix.new(${number(a.z)},${number(a.w)})
    assert_ne(a,b)
    assert_ne(hash(a),hash(b))`;
  }
  {
    const a=bind(t,`let hash_a = hash_two(&Path::new(@@x), &Path::new(@@y));
    let hash_b = hash_two(&Path::new(@@z), &Path::new(@@w));
    assert_ne!(hash_a, hash_b);`);
    if(a)return `    const hash_a=hash_two(Path.new(${literal(a.x)}),Path.new(${literal(a.y)}))
    const hash_b=hash_two(Path.new(${literal(a.z)}),Path.new(${literal(a.w)}))
    assert_ne(hash_a,hash_b)`;
  }
  {
    const a=bind(t,`let nonempty_path = &Path::new(@@x);
    let empty_path = &Path::new(@@y);
    let hash_a = hash_two(nonempty_path, empty_path);
    let hash_b = hash_two(empty_path, nonempty_path);
    assert_ne!(hash_a, hash_b);`);
    if(a)return `    const nonempty_path=Path.new(${literal(a.x)})
    const empty_path=Path.new(${literal(a.y)})
    const hash_a=hash_two(nonempty_path,empty_path)
    const hash_b=hash_two(empty_path,nonempty_path)
    assert_ne(hash_a,hash_b)`;
  }
  throw Error("unsupported hash example");
}

function grammar(t:Row){
  const a=read(t,`impl StableHashCtxt for () {
    fn stable_hash_span(&mut self, _: RawSpan, _: &mut StableHasher) {
        panic!();
    }
    fn def_path_hash(&self, _: RawDefId) -> Fingerprint {
        panic!();
    }
    fn stable_hash_controls(&self) -> StableHashControls {
        panic!();
    }
    fn assert_default_stable_hash_controls(&self, _: &str) {
        panic!();
    }
}
fn hash<T: StableHash>(t: &T) -> Hash128 {
    let mut h = StableHasher::new();
    let hcx = &mut ();
    t.stable_hash(hcx, &mut h);
    h.finish()
}
fn hash_two(a: &impl StableHash, b: &impl StableHash) -> Hash128 {
    let hcx = &mut DummyStableHashCtxt;
    let mut hasher = StableHasher::new();
    a.stable_hash(hcx, &mut hasher);
    b.stable_hash(hcx, &mut hasher);
    hasher.finish()
}
@@@tests`);
  const cases=sections(a.tests);
  need(!cases.imports.length&&cases.items.length>0,"hash tests");
  return {a,cases:cases.items.map(({body})=>{
    const row=read(body,"#[test] fn @name()@@body");
    return {name:row.name[0],code:example(inside(row.body))};
  })};
}

export function hashTests(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["StableHashCtxt","RawDefId","DummyStableHashCtxt","Hash128","test"].every(t=>tokens.includes(t)))return;
  const {cases,emit,notes,d}=visitorSource(tokens,grammar);
  need(!d.modules.length&&d.uses.length===2&&d.uses.every(u=>!u.vis&&!u.extern)&&!d.uses[0].glob&&
    d.uses[0].path.join("::")==="std::path::Path"&&d.uses[0].local==="Path"&&
    d.uses[1].glob&&d.uses[1].path.join("::")==="super","hash test imports");
  const imports="Path,StableHashCtxt,StableHasher,RawSpan,RawDefId,Fingerprint,StableHashControls,str,panic,StableHash,Hash128,DummyStableHashCtxt,usize,DenseBitSet,BitMatrix,assert_ne,stringify,Int,isize,pair,u16,u32,u64,u128,i16,i32,i64,i128";
  distinct(["Unit","hash","hash_two",...imports.split(","),...cases.map(c=>c.name)]);
  const api=hashTestInputs(resolve.recordIndex());
  return emit`import {${imports}} from "${api}"
${notes(0,"impl")}class Unit implements StableHashCtxt{
    stable_hash_span(_:RawSpan,_h:StableHasher){panic()}
    def_path_hash(_:RawDefId):Fingerprint{return panic()}
    stable_hash_controls():StableHashControls{return panic()}
    assert_default_stable_hash_controls(_:str){panic()}
}
function hash<T extends StableHash>(t:T):Hash128{
    const h=StableHasher.new()
    const hcx=new Unit()
    StableHash.stable_hash(t,hcx,h)
    return h.finish(Hash128)
}
${notes(0,"fn","hash_two")}function hash_two(a:Path,b:Path):Hash128{
    const hcx=new DummyStableHashCtxt()
    const hasher=StableHasher.new()
    a.stable_hash(hcx,hasher)
    b.stable_hash(hcx,hasher)
    return hasher.finish(Hash128)
}
${cases.map(({name,code})=>notes(0,"fn",name)+"export function "+name+"(){\n"+code+"\n}").join("\n")}
${notes(0)}if(import.meta.main){
${cases.map(({name})=>"    "+name+"()").join("\n")}
}
`;
}
