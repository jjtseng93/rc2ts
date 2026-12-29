import {read,inside} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {verifyEvent} from "./linked-schema";
import {atomicInputs} from "./intrinsic-inputs";

// Match a dispatch over interned symbols. The typed Machine dictionary
// comes from the current InterpCx, including the associated Provenance.
export function machineCalls(tokens:Row,get:()=>RecordIndex){
  if(!["atomic_rmw","atomic_fence","deref_pointer","AtomicRmwOp","InterpCx"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
impl<'tcx, M: Machine<'tcx>> InterpCx<'tcx, M> {
    pub fn @eval_atomic_intrinsic(
        &mut self,
        intrinsic_name: Symbol,
        @generic_args: ty::GenericArgs<'tcx>,
        @args: &[OpTy<'tcx, M::Provenance>],
        @dest: &PlaceTy<'tcx, M::Provenance>,
        @ret: Option<mir::BasicBlock>,
    ) -> InterpResult<'tcx, bool> {
        let @get_ord_at = |i: usize| {
            let @ordering = @generic_args.const_at(i).to_value();
            @ordering.to_branch()[0].to_value().to_leaf().to_atomic_ordering()
        };
        match intrinsic_name {
            sym::@atomic_load => {
                let @ord = @get_ord_at(1);
                let @_volatile = @generic_args.const_at(2).to_value();
                let [@ptr] = @args else { span_bug!(self.cur_span(), "invalid \`atomic_load\` call") };
                let @place = self.deref_pointer(@ptr)?;
                let val = M::atomic_load(self, &@place, @ord)?;
                self.write_scalar(val, @dest)?;
            }
            sym::@atomic_store => {
                let @ord = @get_ord_at(1);
                let @_volatile = @generic_args.const_at(2).to_value();
                let [@ptr, val] = @args else {
                    span_bug!(self.cur_span(), "invalid \`atomic_store\` call")
                };
                let @place = self.deref_pointer(@ptr)?;
                let val = self.read_immediate(val)?;
                M::atomic_store(self, &@place, &val, @ord)?;
            }
            sym::@atomic_or
            | sym::@atomic_xor
            | sym::@atomic_and
            | sym::@atomic_nand
            | sym::@atomic_xadd
            | sym::@atomic_xsub
            | sym::@atomic_min
            | sym::@atomic_umin
            | sym::@atomic_max
            | sym::@atomic_umax
            | sym::@atomic_xchg => {
                let @num_ty_generics = match intrinsic_name {
                    sym::@atomic_min
                    | sym::@atomic_umin
                    | sym::@atomic_max
                    | sym::@atomic_umax
                    | sym::@atomic_xchg => 1,
                    _ => 2,
                };
                let @ord = @get_ord_at(@num_ty_generics);
                let [@ptr, operand] = @args else {
                    span_bug!(self.cur_span(), "invalid \`{intrinsic_name}\` call")
                };
                let @place = self.deref_pointer(@ptr)?;
                let operand = self.read_immediate(operand)?;
                let op = match intrinsic_name {
                    sym::@atomic_or => AtomicRmwOp::MirOp { op: BinOp::BitOr, neg: false },
                    sym::@atomic_xor => AtomicRmwOp::MirOp { op: BinOp::BitXor, neg: false },
                    sym::@atomic_and => AtomicRmwOp::MirOp { op: BinOp::BitAnd, neg: false },
                    sym::@atomic_nand => AtomicRmwOp::MirOp { op: BinOp::BitAnd, neg: true },
                    sym::@atomic_xadd => AtomicRmwOp::MirOp { op: BinOp::Add, neg: false },
                    sym::@atomic_xsub => AtomicRmwOp::MirOp { op: BinOp::Sub, neg: false },
                    sym::@atomic_min => AtomicRmwOp::Min,
                    sym::@atomic_umin => AtomicRmwOp::Min,
                    sym::@atomic_max => AtomicRmwOp::Max,
                    sym::@atomic_umax => AtomicRmwOp::Max,
                    sym::@atomic_xchg => AtomicRmwOp::Swap,
                    _ => unreachable!(),
                };
                let @res = M::atomic_rmw(self, &@place, op, &operand, @ord)?;
                self.write_scalar(@res, @dest)?;
            }
            sym::@atomic_cxchg | sym::@atomic_cxchgweak => {
                let @success_ord = @get_ord_at(1);
                let @failure_ord = @get_ord_at(2);
                let [@ptr, expected_old, new] = @args else {
                    span_bug!(self.cur_span(), "invalid \`{intrinsic_name}\` call")
                };
                let @place = self.deref_pointer(@ptr)?;
                let expected_old = self.read_immediate(expected_old)?;
                let new = self.read_immediate(new)?;
                let (@actual_old, @success) = M::atomic_compare_exchange(
                    self,
                    &@place,
                    &expected_old,
                    &new,
                     intrinsic_name == sym::@atomic_cxchgweak,
                    @success_ord,
                    @failure_ord,
                )?;
                let @res = Immediate::ScalarPair(@actual_old, Scalar::from_bool(@success));
                self.write_immediate(@res, @dest)?;
            }
            sym::@atomic_fence | sym::@atomic_singlethreadfence => {
                let @ord = @get_ord_at(0);
                let [] = @args else {
                    span_bug!(self.cur_span(), "invalid \`{intrinsic_name}\` call")
                };
                M::atomic_fence(self, @ord, intrinsic_name == sym::@atomic_singlethreadfence)?;
            }
            _ => return interp_ok(false),
        }
        trace!@@event;
        self.return_to_block(@ret)?;
        interp_ok(true)
    }
}
`)}));
  const ctx=get(),log=inside(a.event,"(");
  read(log,'"{:?}",self.dump_place(&@dest)',a);
  verifyEvent(ctx.scope,"trace",log,"trace");
  const symbols=Object.keys(a).filter(k=>k.startsWith("atomic_")).map(k=>a[k][0]);
  const api=atomicInputs(ctx,d,symbols);
  return emit`import {BinOp,mir,ty,Symbol,span_bug,sym,trace,AtomicRmwOp,Immediate,InterpCx,InterpResult,Machine,OpTy,PlaceTy,Scalar,interp_ok,Option,usize,bool,unreachable} from "${api}";

export const impl={
${notes(4,"fn","eval_atomic_intrinsic")}    @eval_atomic_intrinsic<tcx,M extends Machine<tcx>>(
        self:InterpCx<tcx,M>,
        intrinsic_name:Symbol,
        @generic_args:ty.GenericArgs<tcx>,
        @args:readonly OpTy<tcx,M["Provenance"]>[],
        @dest:PlaceTy<tcx,M["Provenance"]>,
        @ret:Option<mir.BasicBlock>,
    ):InterpResult<tcx,bool>{
        const M=self.M;
        let @get_ord_at=(i:usize)=>{
            let @ordering = @generic_args.const_at(i).to_value();
            return @ordering.to_branch()[0].to_value().to_leaf().to_atomic_ordering();
        };

        switch(intrinsic_name){
            case sym.@atomic_load:{
                let @ord = @get_ord_at(1);
                let @_volatile = @generic_args.const_at(2).to_value();
${notes(16,"let","[","ptr","]")}                if(@args.length!==1)return span_bug(self.cur_span(),"invalid \`atomic_load\` call");
                let [@ptr]=@args;

                let @place = self.deref_pointer(@ptr);
                let val = M.atomic_load(self, @place, @ord);
                self.write_scalar(val, @dest);
                break;
            }
            case sym.@atomic_store:{
                let @ord = @get_ord_at(1);
                let @_volatile = @generic_args.const_at(2).to_value();
${notes(16,"let","[","ptr",",","val")}                if(@args.length!==2)return span_bug(self.cur_span(),"invalid \`atomic_store\` call");
                let [@ptr, _val]=@args;

                let @place = self.deref_pointer(@ptr);
                let val = self.read_immediate(_val);
                M.atomic_store(self, @place, val, @ord);
                break;
            }
            case sym.@atomic_or:
            case sym.@atomic_xor:
            case sym.@atomic_and:
            case sym.@atomic_nand:
            case sym.@atomic_xadd:
            case sym.@atomic_xsub:
            case sym.@atomic_min:
            case sym.@atomic_umin:
            case sym.@atomic_max:
            case sym.@atomic_umax:
            case sym.@atomic_xchg:{
                let @num_ty_generics;switch(intrinsic_name){
                    case sym.@atomic_min:
                    case sym.@atomic_umin:
                    case sym.@atomic_max:
                    case sym.@atomic_umax:
                    case sym.@atomic_xchg:@num_ty_generics=1;break;
                    default:@num_ty_generics=2;
                };
                let @ord = @get_ord_at(@num_ty_generics);
                if(@args.length!==2)return span_bug(self.cur_span(),"invalid \`{intrinsic_name}\` call",intrinsic_name);
                let [@ptr, _operand]=@args;

                let @place = self.deref_pointer(@ptr);
                let operand = self.read_immediate(_operand);

                let op;switch(intrinsic_name){
                    case sym.@atomic_or:op=AtomicRmwOp.MirOp({ op: BinOp.BitOr, neg: false});break;
                    case sym.@atomic_xor:op=AtomicRmwOp.MirOp({ op: BinOp.BitXor, neg: false});break;
                    case sym.@atomic_and:op=AtomicRmwOp.MirOp({ op: BinOp.BitAnd, neg: false});break;
                    case sym.@atomic_nand:op=AtomicRmwOp.MirOp({ op: BinOp.BitAnd, neg: true});break;
                    case sym.@atomic_xadd:op=AtomicRmwOp.MirOp({ op: BinOp.Add, neg: false});break;
                    case sym.@atomic_xsub:op=AtomicRmwOp.MirOp({ op: BinOp.Sub, neg: false});break;
                    case sym.@atomic_min:op=AtomicRmwOp.Min;break;
                    case sym.@atomic_umin:op=AtomicRmwOp.Min;break;
                    case sym.@atomic_max:op=AtomicRmwOp.Max;break;
                    case sym.@atomic_umax:op=AtomicRmwOp.Max;break;
                    case sym.@atomic_xchg:op=AtomicRmwOp.Swap;break;
                    default:return unreachable();
                };

                let @res = M.atomic_rmw(self, @place, op, operand, @ord);
                self.write_scalar(@res, @dest);
                break;
            }
            case sym.@atomic_cxchg: case sym.@atomic_cxchgweak:{
                let @success_ord = @get_ord_at(1);
                let @failure_ord = @get_ord_at(2);
                if(@args.length!==3)return span_bug(self.cur_span(),"invalid \`{intrinsic_name}\` call",intrinsic_name);
                let [@ptr, _expected_old, _new_]=@args;

                let @place = self.deref_pointer(@ptr);
                let expected_old = self.read_immediate(_expected_old);
                let new_ = self.read_immediate(_new_);

                let [@actual_old, @success] = M.atomic_compare_exchange(
                    self,
                    @place,
                    expected_old,
                    new_,
                    intrinsic_name === sym.@atomic_cxchgweak,
                    @success_ord,
                    @failure_ord,
                );
                let @res = Immediate.ScalarPair(@actual_old, Scalar.from_bool(@success));
                self.write_immediate(@res, @dest);
                break;
            }
            case sym.@atomic_fence: case sym.@atomic_singlethreadfence:{
                let @ord = @get_ord_at(0);
                if(@args.length!==0)return span_bug(self.cur_span(),"invalid \`{intrinsic_name}\` call",intrinsic_name);

                M.atomic_fence(self, @ord, intrinsic_name === sym.@atomic_singlethreadfence);
                break;
            }

${notes(12,"_","=>","return")}            default:return interp_ok(false);
        }

        trace("{:?}")?.(self.dump_place(@dest));
        self.return_to_block(@ret);
        return interp_ok(true);
    }
}
`+notes(0);
}
