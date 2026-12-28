import {TimingRecord,TimingSection,TimingSectionHandler} from "../output/rustc_errors/src/timings";

class Emitter {
  private last=0n;
  reenter=false;
  constructor(private readonly handler:TimingSectionHandler){}
  bug(msg:string):never{throw Error(msg);}
  emit_timing_section_start(record:TimingRecord){
    if(this.reenter)this.handler.end_section(this,record.section);
    this.log("start",record);
  }
  emit_timing_section_end(record:TimingRecord){this.log("end",record);}
  private log(action:string,record:TimingRecord){
    if(record.timestamp<this.last||TimingRecord.timestamp(record)!==record.timestamp)throw Error("clock ran backwards");
    this.last=record.timestamp;
    console.log(action,TimingRecord.section(record));
  }
}

const {Codegen,Linking}=TimingSection;
const off=TimingSectionHandler.new(false),handler=TimingSectionHandler.new(true),dcx=new Emitter(handler);
off.start_section(dcx,Linking);
off.end_section(dcx,Codegen);
off.section_guard(dcx,Codegen).drop();
handler.start_section(dcx,Linking);
handler.end_section(dcx,Linking);
{
  using guard=handler.section_guard(dcx,Codegen);
}
dcx.reenter=true;
try{
  handler.start_section(dcx,Linking);
}catch{
  console.log("reentry rejected");
}
dcx.reenter=false;
handler.end_section(dcx,Linking);
