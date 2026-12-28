// Validate both enum declarations before generating the linked path and
// its lazy operations. The mandatory base operation starts the chain.
import {basename} from "node:path";
import {inside,read} from "./choice-head";
import type {Row} from "./item-syntax";
import {linkedInputs} from "./linked-ops-inputs";
import {recordOperations} from "./op-slots";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const h=read(row,`
pub(crate) type @UserTypeIndices = SmallVec<[UserTypeAnnotationIndex; @@capacity]>;
#[derive(Debug)]
pub(crate) enum @ProjectedUserTypesOp @@shape
#[derive(Debug)]
pub(crate) enum @ProjectedUserTypesNode<'@lt> {
    None,
    @Chain { @parent: &'@lt Self, @op: @ProjectedUserTypesOp },
}
impl<'@lt> @ProjectedUserTypesNode<'@lt> {
    pub(crate) fn @push_user_types(&'@lt self, @base_types: @UserTypeIndices) -> Self {
        assert!(!@base_types.is_empty());
        Self::@Chain { @parent: self, @op: @ProjectedUserTypesOp::@PushUserTypes { @base_types } }
    }
    fn @maybe_push(&'@lt self, @op_fn: impl FnOnce() -> @ProjectedUserTypesOp) -> Self {
        match self {
            Self::None => Self::None,
            Self::@Chain { .. } => Self::@Chain { @parent: self, @op: @op_fn() },
        }
    }
    pub(crate) fn @index(&'@lt self) -> Self {
        self.@maybe_push(|| @ProjectedUserTypesOp::@Index)
    }
    pub(crate) fn @subslice(&'@lt self, from: u64, to: u64) -> Self {
        self.@maybe_push(|| @ProjectedUserTypesOp::@Subslice { from, to })
    }
    pub(crate) fn @deref(&'@lt self) -> Self {
        self.@maybe_push(|| @ProjectedUserTypesOp::@Deref)
    }
    pub(crate) fn @leaf(&'@lt self, @field: FieldIdx) -> Self {
        self.@maybe_push(|| @ProjectedUserTypesOp::@Leaf { @field })
    }
    pub(crate) fn @variant_method(
        &'@lt self,
        @adt_def: AdtDef<'_>,
        @variant: VariantIdx,
        @field: FieldIdx,
    ) -> Self {
        self.@maybe_push(|| {
            let @name = @adt_def.variant(@variant).name;
            @ProjectedUserTypesOp::@Variant { @name, @variant, @field }
        })
    }
    fn @iter_ops_reversed(&'@lt self) -> impl Iterator<Item = &'@lt @ProjectedUserTypesOp> {
        let mut @next = self;
        iter::from_fn(move || match @next {
            Self::None => None,
            Self::@Chain { @parent, @op } => {
                @next = @parent;
                Some(@op)
            }
        })
    }
    pub(crate) fn @build_user_type_projections(&self) -> Option<Box<UserTypeProjections>> {
        if matches!(self, Self::None) {
            return None;
        }
        let @ops_reversed = self.@iter_ops_reversed().collect::<Vec<_>>();
        assert_matches!(@ops_reversed.last(), Some(@ProjectedUserTypesOp::@PushUserTypes { .. }));
        let mut @projections = vec![];
        for @op in @ops_reversed.into_iter().rev() {
            match *@op {
                @ProjectedUserTypesOp::@PushUserTypes { ref @base_types } => {
                    assert!(!@base_types.is_empty());
                    for &base in @base_types {
                        @projections.push(UserTypeProjection { base, projs: vec![] })
                    }
                }
                @ProjectedUserTypesOp::@Index => {
                    for @p in &mut @projections {
                        @p.projs.push(ProjectionElem::Index(()))
                    }
                }
                @ProjectedUserTypesOp::@Subslice { from, to } => {
                    for @p in &mut @projections {
                        @p.projs.push(ProjectionElem::Subslice { from, to, from_end: true })
                    }
                }
                @ProjectedUserTypesOp::@Deref => {
                    for @p in &mut @projections {
                        @p.projs.push(ProjectionElem::Deref)
                    }
                }
                @ProjectedUserTypesOp::@Leaf { @field } => {
                    for @p in &mut @projections {
                        @p.projs.push(ProjectionElem::Field(@field, ()))
                    }
                }
                @ProjectedUserTypesOp::@Variant { @name, @variant, @field } => {
                    for @p in &mut @projections {
                        @p.projs.push(ProjectionElem::Downcast(Some(@name), @variant));
                        @p.projs.push(ProjectionElem::Field(@field, ()));
                    }
                }
            }
        }
        Some(Box::new(UserTypeProjections { contents: @projections }))
    }
}
`);
  const body=inside(h.shape);
  // Every SmallVec version in scope supports the inline capacities 0..32
  // without const generics. The backing vector still grows on demand.
  const capacity=h.capacity[0];
  need(/^\d+$/.test(capacity)&&Number(capacity)<=32,"unsupported inline capacity");
  delete h.capacity;
  delete h.shape;
  const a=read(body,`
    @PushUserTypes { @base_types: @UserTypeIndices },
    @Index,
    @Subslice { from: u64, to: u64 },
    @Deref,
    @Leaf { @field: FieldIdx },
    @Variant { @name: Symbol, @variant: VariantIdx, @field: FieldIdx },
`,h);
  const names=new Set("SmallVec Box Self None Some Operations tag kind from to base projs iter assert constructor prototype".split(" "));
  for(const [id,[k]] of Object.entries(a)){
    if(id==="lt"||id==="variant_method"&&k===a.variant[0])continue;
    const name=typeName(k);
    need(!names.has(name),"shadowed operation "+name);
    names.add(name);
  }
  return {a,body,capacity};
}

export function linkedOperations(tokens:Row,get:()=>RecordIndex){
  if(!["SmallVec","UserTypeProjection","ProjectionElem","FnOnce","from_fn","assert_matches"].every(id=>tokens.includes(id)))return;
  const {a,d,body,capacity,notes,emit}=visitorSource(tokens,parse),ctx=get();
  const {declaration,api}=recordOperations(body,a.ProjectedUserTypesOp[0],"./"+basename(ctx.relative(ctx.scope)));
  const {local,abi,projection,ty,sym}=linkedInputs(ctx,d,api);
  return `${notes(0,"use")}import { assert, assert_matches, iter, Operations, Cases, u64, Some, None, Box, Option } from "${local}";
import type { FieldIdx, VariantIdx } from "${abi}";
import { smallvec } from "@rc2ts/collections";
import { ProjectionElem, UserTypeProjection, UserTypeProjections } from "${projection}";
import type { AdtDef, UserTypeAnnotationIndex } from "${ty}";
import type { Symbol } from "${sym}";

`+emit`${notes(0, "type", "UserTypeIndices")}export type @UserTypeIndices = smallvec.SmallVec<[UserTypeAnnotationIndex, ${capacity}]>;
${notes(0, "enum", "ProjectedUserTypesOp")}${declaration}

export class @ProjectedUserTypesNode {
    static get None(): Self { return new Self(null); }
    private constructor(private @Chain: {@parent: Self, @op: @ProjectedUserTypesOp} | null) {}

    public @push_user_types(@base_types: @UserTypeIndices): Self {
        assert(!@base_types.is_empty());
${notes(8, "Self", "::", "Chain")}        return new Self({ @parent: this, @op: @ProjectedUserTypesOp.@PushUserTypes({@base_types}) });
    }
${notes(4, "fn", "maybe_push")}    private @maybe_push(@op_fn: () => @ProjectedUserTypesOp): Self {
        if (!this.@Chain) return Self.None;
        return new Self({ @parent: this, @op: @op_fn() });
    }
    public @index(): Self {
        return this.@maybe_push(() => @ProjectedUserTypesOp.@Index);
    }
    public @subslice(from: u64, to: u64): Self {
        return this.@maybe_push(() => @ProjectedUserTypesOp.@Subslice({from, to}));
    }
    public @deref(): Self {
        return this.@maybe_push(() => @ProjectedUserTypesOp.@Deref);
    }
    public @leaf(@field: FieldIdx): Self {
        return this.@maybe_push(() => @ProjectedUserTypesOp.@Leaf({ @field}));
    }
    public @variant_method(@adt_def: AdtDef, @variant: VariantIdx, @field: FieldIdx): Self {
        return this.@maybe_push(() => {
            let @name = @adt_def.variant(@variant).name;
            return @ProjectedUserTypesOp.@Variant({ @name, @variant, @field});
        });
    }
${notes(4, "fn", "iter_ops_reversed")}    private @iter_ops_reversed() {
        let @next: Self = this;
        return iter.from_fn(() => {
            if (!@next.@Chain) return None;
            let { @parent, @op } = @next.@Chain;
            @next = @parent;
            return Some(@op);
        });
    }
${notes(4, "fn", "build_user_type_projections")}    public @build_user_type_projections(): Option<Box<UserTypeProjections>> {
${notes(8, "if", "matches")}        if (!this.@Chain) return None;
        let @ops_reversed = this.@iter_ops_reversed().collect();
${notes(8, "assert_matches", "!")}        assert_matches(@ops_reversed.last(), Some(@ProjectedUserTypesOp.kind.@PushUserTypes));
        let @projections: UserTypeProjection[] = [];
        for (let @op of @ops_reversed.into_iter().rev()) {
            switch (@op.tag) {
                case @ProjectedUserTypesOp.kind.@PushUserTypes: {
                    let {@base_types} = @op;
                    assert(!@base_types.is_empty());
                    for (let base of @base_types.iter()) {
                        @projections.push({base, projs: []});
                    }
                    break;
                }
                case @ProjectedUserTypesOp.kind.@Index: {
                    for (let @p of @projections) {
                        @p.projs.push(ProjectionElem.Index());
                    }
                    break;
                }
                case @ProjectedUserTypesOp.kind.@Subslice: {
                    let {from, to} = @op;
                    for (let @p of @projections) {
                        @p.projs.push(ProjectionElem.Subslice({from, to, from_end: true}));
                    }
                    break;
                }
                case @ProjectedUserTypesOp.kind.@Deref: {
                    for (let @p of @projections) {
                        @p.projs.push(ProjectionElem.Deref);
                    }
                    break;
                }
                case @ProjectedUserTypesOp.kind.@Leaf: {
                    let {@field} = @op;
                    for (let @p of @projections) {
                        @p.projs.push(ProjectionElem.Field(@field));
                    }
                    break;
                }
                case @ProjectedUserTypesOp.kind.@Variant: {
                    let {@name, @variant, @field} = @op;
                    for (let @p of @projections) {
                        @p.projs.push(ProjectionElem.Downcast(Some(@name), @variant));
                        @p.projs.push(ProjectionElem.Field(@field));
                    }
                }
            }
        }
        return Some(Box.new({contents: @projections}));
    }
}

type Self = @ProjectedUserTypesNode; const Self = @ProjectedUserTypesNode;
${notes(0)}`;
}
