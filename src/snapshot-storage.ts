// A log and a map are borrowed independently. Each constrained impl
// supplies a typed view over the same storage. No mutation or rollback
// behavior is inferred from the tests that exercise it.
import {ident} from "./byte-scans";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {members} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {testProviderTokens,type RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function dependency(row:Row|undefined,src:string){
  const required=rustTokens(src);
  need(row?.some((t,i)=>t===required[0]&&required.every((v,j)=>row[i+j]===v)),src);
}

function providers(scope:RecordScope){
  for(const path of ["borrow::Borrow","borrow::BorrowMut","hash::Hash","marker::PhantomData","ops"])
    need(scope.find([path.split("::").at(-1)!])?.external==="core::"+path,"snapshot import "+path);
  need(["Clone","Eq","Default","Some","None","Option"].every(n=>scope.prelude(n)),"snapshot prelude");
  const fx=scope.find(["FxHashMap"]);
  need(fx?.kind==="type"&&fx.name==="FxHashMap"&&fx.owner.registry==="rustc-hash-2.1.4"&&
    fx.owner.find(["HashMap"])?.owner.id==="std::collections::hash::map","map storage");
  dependency(fx.owner.packageTokens?.(),"pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;");
  const log=scope.find(["VecLog"])?.owner;
  need(log?.registry==="ena-0.14.4"&&log.id==="ena::undo_log","undo log registry");
  for(const name of ["Snapshot","VecLog","Rollback","Snapshots","UndoLogs"]){
    const b=scope.find([name]);
    need(b?.owner.id===log.id&&b.owner.registry===log.registry&&b.name===name&&
      b.kind===(name==="VecLog"||name==="Snapshot"?"struct":"trait"),"undo provider "+name);
  }
  const row=log.packageTokens?.();
  // This version records every action, even before the first snapshot.
  // The root commit checks its initial length and only then clears it.
  for(const src of [
    "pub struct Snapshot{undo_len:usize,}",
    "pub struct VecLog<T>{log:Vec<T>,num_open_snapshots:usize,}",
    "fn default()->Self{VecLog{log:Vec::new(),num_open_snapshots:0,}}",
    "fn push(&mut self,undo:T){self.log.push(undo);}",
    "fn clear(&mut self){self.log.clear();self.num_open_snapshots=0;}",
    "fn start_snapshot(&mut self)->Snapshot{self.num_open_snapshots+=1;Snapshot{undo_len:self.log.len(),}}",
    "fn assert_open_snapshot(&self,snapshot:&Snapshot){assert!(self.log.len()>=snapshot.undo_len);assert!(self.num_open_snapshots>0);}",
    "self.assert_open_snapshot(&snapshot);if self.log.len()>snapshot.undo_len{let mut values=values();while self.log.len()>snapshot.undo_len{values.reverse(self.log.pop().unwrap());}}self.num_open_snapshots-=1;",
    "self.assert_open_snapshot(&snapshot);if self.num_open_snapshots==1{assert!(snapshot.undo_len==0);self.log.clear();}self.num_open_snapshots-=1;"
  ])dependency(row,src);
}

function storage(scope:RecordScope,tokens:Row){
  const {imports,header,items,footer}=sections(tokens);
  providers(scope);
  const a:Capture={};
  requireShape(imports,`use std::borrow::{Borrow,BorrowMut};
    use std::hash::Hash; use std::marker::PhantomData; use std::ops; use crate::fx::FxHashMap;`,a);
  const lines=[...header,'import { Borrow, BorrowMut, PhantomData, None, bool, Option, Ref, Default, clone } from "@rc2ts/linked";',
    'import { FxHashMap } from "@rc2ts/linked";'];
  function render(template:string){
    // Object field shorthand is valid only when the captured binding
    // actually has the payload field's spelling.
    if(a.key==="key")template=template.replaceAll("key:@key","@key");
    if(a.old==="old_value")template=template.replaceAll("old_value:@old","@old");
    return substitute(template,a);
  }
  function item(pattern:string,output:string){
    const part=items.shift();
    need(part,pattern);
    requireShape(part.body,pattern,a);
    lines.push(...part.docs,...part.comments,output.includes("@rc2ts/")?output:render(output));
  }
  item("pub use crate::undo_log::Snapshot;",'export { Snapshot } from "@rc2ts/linked";');
  item("use crate::undo_log::{Rollback,Snapshots,UndoLogs,VecLog};",'import { Rollback, Snapshot, UndoLogs, VecLog } from "@rc2ts/linked";');
  item("pub type @storage<@K,@V>=@table<@K,@V,FxHashMap<@K,@V>,()>;",
    "\nexport type @storage<@K,@V> = @table<@K,@V,FxHashMap<@K,@V>,null>;");
  item("pub type @ref<'@a,@K,@V,@L>=@table<@K,@V,&'@a mut FxHashMap<@K,@V>,&'@a mut @L>;",
    "export type @ref<$@a,@K,@V,@L> = @table<@K,@V,FxHashMap<@K,@V>,@L>;");
  const args="@K,@V,@M,@L",map="@table<"+args+">",generics="@K,@V,@M=FxHashMap<@K,@V>,@L=VecLog<@undo<@K,@V>>";
  item(`#[derive(Clone)] pub struct @table<@K,@V,@M=FxHashMap<@K,@V>,@L=VecLog<@undo<@K,@V>>>{
    @map:@M,@log:@L,@marker:PhantomData<(@K,@V)>,}`,
    `export interface @table<${generics}> {
    @map: @M;
    @log: @L;
    @marker: PhantomData<[@K,@V]>;
}`);
  item(`impl<${args}> Default for ${map} where @M:Default,@L:Default,{
    fn default()->Self{@table{@map:Default::default(),@log:Default::default(),@marker:PhantomData}}}`,
    `export const @table = {
    default<${generics}>(DefaultMap: Default<@M>, DefaultLog: Default<@L>): ${map} {
        return { @map: DefaultMap.default(), @log: DefaultLog.default(), @marker: PhantomData }
    }
}`);
  item("#[derive(Clone)] pub enum @undo<@K,@V>{@added(@K),@over(@K,@V),@purged,}",
    `export type @undo<@K,@V> = {tag:"@added";key:@K}|{tag:"@over";key:@K;old_value:@V}|{tag:"@purged"};`);
  distinct([a.K,a.V,a.M,a.L,a.table,a.undo,a.storage,a.ref,"impl","implMap","impl"+a.table,"implIndex","implRollback","implFx",
    "Default","DefaultMap","DefaultLog","FxHashMap","PhantomData","Rollback","VecLog","UndoLogs","Snapshot","Ref","Option"]);
  distinct([a.map,a.log,a.marker]);distinct([a.added,a.over,a.purged]);
  item(`impl<${args}> ${map}{
    #[inline] pub fn @with<@L2>(&mut self,@log:@L2)->@table<@K,@V,&mut @M,@L2>{
      @table{@map:&mut self.@map,@log,@marker:PhantomData}}}`,
    `export function impl<${args}>(self: ${map}) {
    return {
        @with<@L2>(this: {}, @log: @L2): @table<@K,@V,@M,@L2> {
            return { @map: self.@map, @log, @marker: PhantomData }
        }
    }
}`);
  function block(pattern:string,head:string){
    const part=items.shift();
    need(part,pattern);
    const open=part.body.indexOf("{");
    requireShape(part.body.slice(0,open+1),pattern+"{",a);
    lines.push("",...part.docs,...part.comments,substitute(head,a),"    return {");
    const methods=[...members(part.body,open)];
    return (pattern:string,output:string)=>{
      const d=methods.shift();
      need(d,pattern);
      requireShape(d.row,pattern,a);
      lines.push(render(output)+(methods.length?",":"\n    }\n}"));
      return methods.length;
    };
  }
  const bound="@K:Hash+Clone+Eq,",log="@undo<@K,@V>";
  const change=block(`impl<${args}> ${map} where ${bound}
    @M:BorrowMut<FxHashMap<@K,@V>>+Borrow<FxHashMap<@K,@V>>,@L:UndoLogs<${log}>,`,
    `export function implMap<${args}>(self: ${map} & {
    @map: BorrowMut<FxHashMap<@K,@V>> & Borrow<FxHashMap<@K,@V>>;
    @log: UndoLogs<${log}>
}) {`);
  change("pub fn @clear(&mut self){self.@map.borrow_mut().clear();self.@log.clear();}",
    `        @clear(this: {}) {
            self.@map.borrow_mut().clear();
            self.@log.clear();
        }`);
  const previous="self.@log.push(@undo::@over(@key,@old));";
  const update=`let @old = old.value;
                self.@log.push({tag:"@over", key:@key, old_value:@old});`;
  change(`pub fn @insert(&mut self,@key:@K,@value:@V)->bool{
    match self.@map.borrow_mut().insert(@key.clone(),@value){
      None=>{self.@log.push(@undo::@added(@key));true}
      Some(@old)=>{${previous}false}}}`,
    `        @insert(this: {}, @key: @K, @value: @V): bool {
            let old = self.@map.borrow_mut().insert(clone(@key), @value);
            if (old === None) {
                self.@log.push({tag:"@added", key:@key});
                return true
            } else {
                ${update}
                return false
            }
        }`);
  change(`pub fn @remove(&mut self,@key:@K)->bool{
    match self.@map.borrow_mut().remove(&@key){Some(@old)=>{${previous}true}None=>false,}}`,
    `        @remove(this: {}, @key: @K): bool {
            let old = self.@map.borrow_mut().remove(@key);
            if (old !== None) {
                ${update}
                return true
            } else { return false }
        }`);
  need(!change("pub fn @get(&self,@key:&@K)->Option<&@V>{self.@map.borrow().get(@key)}",
    "        @get(this: {}, @key: @K): Option<Ref<@V>> { return self.@map.borrow().get(@key) }"),"all map methods");
  const snapshots=block(`impl<@K,@V> @table<@K,@V> where ${bound}`,
    "export function impl@table<@K,@V>(self: @table<@K,@V>) {");
  snapshots("pub fn @start(&mut self)->Snapshot{self.@log.start_snapshot()}",
    "        @start(this: {}): Snapshot { return self.@log.start_snapshot() }");
  snapshots("pub fn @commit(&mut self,@token:Snapshot){self.@log.commit(@token)}",
    "        @commit(this: {}, @token: Snapshot) { self.@log.commit(@token) }");
  need(!snapshots(`pub fn @rollback(&mut self,@token:Snapshot){
    let @local=&mut self.@map;self.@log.rollback_to(||@local,@token)}`,
    `        @rollback(this: {}, @token: Snapshot) {
            let @local = implFx(self.@map);
            self.@log.rollback_to(() => @local, @token)
        }`),"all snapshot methods");
  item(`impl<'@k,${args}> ops::Index<&'@k @K> for ${map} where ${bound}@M:Borrow<FxHashMap<@K,@V>>,{
    type Output=@V;fn index(&self,@key:&'@k @K)->&@V{&self.@map.borrow()[@key]}}`,
    `export function implIndex<$@k,${args}>(self: ${map} & { @map: Borrow<FxHashMap<@K,@V>> }) {
    type Output = @V;
    return { index(this: {}, @key: @K): Output { return self.@map.borrow().index(@key) } }
}`);
  item(`impl<${args}> Rollback<${log}> for ${map} where @K:Eq+Hash,@M:Rollback<${log}>,{
    fn reverse(&mut self,@entry:${log}){self.@map.reverse(@entry)}}`,
    `export function implRollback<${args}>(self: ${map} & { @map: Rollback<${log}> }) {
    return { reverse(this: {}, @entry: ${log}) { self.@map.reverse(@entry) } }
}`);
  item(`impl<@K,@V> Rollback<${log}> for FxHashMap<@K,@V> where @K:Eq+Hash,{
    fn reverse(&mut self,@entry:${log}){match @entry{
      @undo::@added(@key)=>{self.remove(&@key);}
      @undo::@over(@key,@old)=>{self.insert(@key,@old);}
      @undo::@purged=>{}}}}`,
    `export function implFx<@K,@V>(self: FxHashMap<@K,@V>) {
    return {
        reverse(this: {}, @entry: ${log}) {
            switch (@entry.tag) {
                case "@added": { let {key:@key} = @entry; self.remove(@key); break }
                case "@over": { let {key:@key, old_value:@old} = @entry; self.insert(@key, @old); break }
                case "@purged": {}
            }
        }
    }
}`);
  need(!items.length,"all snapshot declarations");
  distinct([a.start,a.commit,a.rollback,a.with,a.clear,a.insert,a.remove,a.get]);
  distinct([a.key,a.value,a.old,"old","None","clone","self"]);
  distinct([a.token,a.local,"self","implFx"]);
  distinct([a.L2,a.K,a.V,a.M,a.L]);
  need(![a.entry,a.log].includes("self"),"snapshot receiver");
  return {a,ts:[...lines,...footer,""].join("\n")};
}

export function snapshotStorage(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["Rollback","UndoLogs","VecLog","BorrowMut","Snapshot","FxHashMap"].every(t=>tokens.includes(t)))return;
  return storage(resolve.recordIndex().scope,tokens).ts;
}

// Resolve a method by its defining impl, then keep the same receiver view
// for the lifetime of a test. This allows custom logs and indexing to retain
// distinct Rust bounds rather than copying operations onto a prototype.
function testBody(input:Row,a:Capture){
  const c=new MethodSyntax(input),lines:Row=[],declared=new Set<string>();
  function integer(){
    const lit=c.take();
    need(/^(0|[1-9][0-9]*)$/.test(lit)&&Number(lit)<=2147483647,"snapshot i32 key");
    return lit;
  }
  function literal(){
    const str=stringToken(c.take());
    need(str!==undefined,"snapshot string literal");
    return JSON.stringify(str);
  }
  c.need("let","mut");
  const id=ident(c);
  c.need("=",a.table,"::","default","(",")",";");
  let index=false;
  while(c.peek()){
    if(c.peek().startsWith("//")){lines.push(c.take());continue;}
    if(c.accept("let")){
      const slot=ident(c);
      need(!declared.has(slot),"snapshot name");
      declared.add(slot);
      c.need("=",id,".",a.start,"(",")");
      lines.push("let "+slot+" = snap."+a.start+"();");
    }else if(c.accept("assert_eq","!","(",id)){
      if(c.accept("[","&")){
        const key=integer();
        c.need("]",",");
        lines.push("assert_eq(read.index("+key+"), "+literal()+");");
        index=true;
      }else{
        c.need(".",a.get,"(","&");
        const key=integer();
        c.need(")",",","None");
        lines.push("assert_eq("+id+"."+a.get+"("+key+"), None);");
      }
      c.need(")");
    }else{
      c.need(id,".");
      const method=ident(c);
      c.need("(");
      if(method===a.insert){
        const key=integer();
        c.need(",");
        lines.push(id+"."+method+"("+key+", "+literal()+");");
      }else if(method===a.remove){
        lines.push(id+"."+method+"("+integer()+");");
      }else if(method===a.clear){
        lines.push(id+"."+method+"();");
      }else{
        const token=ident(c);
        need((method===a.commit||method===a.rollback)&&declared.has(token),"snapshot receiver or token");
        lines.push("snap."+method+"("+token+");");
      }
      c.need(")");
    }
    c.need(";");
  }
  distinct([id,"s","read","snap","init","assert_eq","None","implMap","impl"+a.table,"implIndex",...declared]);
  return ["let s = init(), "+id+" = implMap(s), snap = impl"+a.table+"(s)"+(index?", read = implIndex(s)":"")+";",...lines].join("\n");
}

export function snapshotTests(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!resolve.cfg?.has("test")||!["test","super","assert_eq","default","rollback_to"].every(t=>tokens.includes(t)))return;
  const c=new MethodSyntax(tokens);
  if(!c.accept("use","super","::")||c.peek()==="*"||c.peek()==="{")return;
  const id=ident(c);
  if(!c.accept(";"))return;
  const ctx=resolve.recordIndex(),s=ctx.scope,b=s.find([id]);
  if(!b?.owner.local||b.kind!=="struct"||b.name!==id||b.owner!==s.parent?.()||!b.owner.find(["UndoLogs"]))return;
  need(["test","should_panic","assert_eq","None","Default"].every(n=>s.prelude(n)),"snapshot test prelude");
  const {a,ts}=storage(b.owner,testProviderTokens(b.owner));
  const loaded=ctx.load(b.owner),strip=(text:string)=>text.split("\n").filter(l=>l.trim()&&!l.trimStart().startsWith("//")).join("\n");
  need(a.table===id&&loaded&&strip(ts)===strip(loaded),"snapshot provider differs in test cfg");
  const names:Row=[],tests:Row=[];
  let panic=false;
  while(c.peek()){
    if(c.peek().startsWith("//")){tests.push(c.take());continue;}
    c.need("#","[","test","]");
    const fail=c.accept("#","[","should_panic","]");
    c.need("fn");
    const name=ident(c);
    names.push(name);
    c.need("(",")");
    const body=testBody(c.group("{"),a);
    panic||=fail;
    tests.push("export function "+name+"() {",indent(fail?"should_panic(() => {\n"+indent(body)+"\n});":body),"}","");
  }
  const imported=[id,"implMap","impl"+id,"implIndex"],native=["FxHashMap","VecLog","assert_eq","None"];
  if(panic)native.push("should_panic");
  distinct([...imported,...native,...names,"init"]);
  return ["import { "+imported.join(", ")+" } from "+JSON.stringify(ctx.relative(b.owner))+";",
    'import { '+native.join(", ")+' } from "@rc2ts/linked";',"",
    "function init() { return "+id+".default<number,string>(FxHashMap, VecLog) }","",...tests,
    "if (import.meta.main) {",...names.map(n=>"    "+n+"();"),"}",""].join("\n");
}
