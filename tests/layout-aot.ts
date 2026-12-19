import {Size,LayoutCx,LayoutTy,ReprOptions} from "../src/layout";

const byte=new LayoutTy("Uint",[],1),word=new LayoutTy("Uint",[],4);
const record=new LayoutTy("Adt",[byte,word,byte],0,new ReprOptions(true));
const cx=new LayoutCx();
const layout=cx.layout_of(record);
const offset=layout.fields.offsets.at(1);
if(!(offset instanceof Size)||layout.size.bytes!==12 || layout.align!==4 || offset.bytes!==4)throw Error("repr(C)");
const tagged=new LayoutTy("Adt",[],0,new ReprOptions(true),[record,new LayoutTy("Adt",[byte])]);
const data=cx.layout_of(tagged);
let tag:Size|undefined;
for(const v of data.multiple??[])tag=v.fields.offsets.at(0);
if(!(tag instanceof Size)||data.size.bytes!==16||tag.bytes!==4)throw Error("enum");
