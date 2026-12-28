// Reusable method shapes for pattern iterators. Names following @ are
// bound by the Rust declaration and checked again at each reference.
import {shape,type Capture} from "./record-repetitions";
import {distinct} from "./expansion-bridge";
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";

type Rules=[string,string][];
export const columnMethods:Rules=[
  [`pub fn new(@arms: &[MatchArm<'p, Cx>]) -> Self {
        let patterns = Vec::with_capacity(@arms.len());
        let mut @column = PatternColumn { patterns };
        for @arm in @arms {
            @column.expand_and_push(PatOrWild::Pat(@arm.pat));
        }
        @column
    }`,
`    public static new<Cx extends PatCx<Cx>>(@arms: readonly MatchArm<Cx>[]): PatternColumn<Cx> {
        let patterns = Vec.with_capacity<DeconstructedPat<Cx>>(@arms.length);
        let @column = new PatternColumn(patterns);
        for (let @arm of @arms) {
            @column.expand_and_push(PatOrWild.Pat(@arm.pat));
        }
        return @column;
    }`],
  [`fn expand_and_push(&mut self, @pat: PatOrWild<'p, Cx>) {
        if @pat.is_or_pat() {
            self.patterns.extend(
                @pat.flatten_or_pat().into_iter().filter_map(|@pat_or_wild| @pat_or_wild.as_pat()),
            )
        } else if let Some(@pat) = @pat.as_pat() {
            self.patterns.push(@pat)
        }
    }`,
`    private expand_and_push(@pat: PatOrWild<Cx>) {
        if (@pat.is_or_pat()) {
            this.patterns.extend(@pat.flatten_or_pat().into_iter().filter_map(@pat_or_wild => @pat_or_wild.as_pat()));
        } else {
            let $@pat = @pat.as_pat();
            if ($@pat !== None) this.patterns.push($@pat);
        }
    }`],
  [`pub fn head_ty(&self) -> Option<&Cx::Ty> {
        self.patterns.first().map(|@pat| @pat.ty())
    }`,
`    public head_ty(): Option<Cx["Ty"]> {
        return this.patterns.first()?.ty() ?? None;
    }`],
  [`pub fn iter(&self) -> impl Iterator<Item = &'p DeconstructedPat<Cx>> {
        self.patterns.iter().copied()
    }`,
`    public iter() {
        return this.patterns.iter().copied();
    }`],
  [`pub fn analyze_ctors(
        &self,
        @cx: &Cx,
        @ty: &Cx::Ty,
    ) -> Result<SplitConstructorSet<Cx>, Cx::Error> {
        let @column_ctors = self.patterns.iter().map(|@p| @p.ctor());
        let @ctors_for_ty = @cx.ctors_for_ty(@ty)?;
        Ok(@ctors_for_ty.split(@column_ctors))
    }`,
`    public analyze_ctors(@cx: Cx, @ty: Cx["Ty"]): Result<SplitConstructorSet<Cx>, Cx["Error"]> {
        let @column_ctors = this.patterns.iter().map(@p => @p.ctor());
        let @ctors_for_ty = @cx.ctors_for_ty(@ty);
        if (!@ctors_for_ty.ok) return Err(@ctors_for_ty.error);
        return Ok(@ctors_for_ty.value.split(@column_ctors));
    }`],
  [`pub fn specialize(
        &self,
        @cx: &Cx,
        @ty: &Cx::Ty,
        @ctor: &Constructor<Cx>,
    ) -> Vec<PatternColumn<'p, Cx>> {
        let @arity = @ctor.arity(@cx, @ty);
        if @arity == 0 {
            return Vec::new();
        }
        let mut @specialized_columns: Vec<_> =
            (0..@arity).map(|_| Self { patterns: Vec::new() }).collect();
        let @relevant_patterns =
            self.patterns.iter().filter(|@pat| @ctor.is_covered_by(@cx, @pat.ctor()).unwrap_or(false));
        for @pat in @relevant_patterns {
            let @specialized = @pat.specialize(@ctor, @arity);
            for (@subpat, @column) in @specialized.into_iter().zip(&mut @specialized_columns) {
                @column.expand_and_push(@subpat);
            }
        }
        @specialized_columns
    }`,
`    public specialize(@cx: Cx, @ty: Cx["Ty"], @ctor: Constructor<Cx>): Array<PatternColumn<Cx>> {
        let @arity = @ctor.arity(@cx, @ty);
        if (@arity === 0) {
            return [];
        }

        let @specialized_columns = range(0, @arity).map(_ => new PatternColumn<Cx>(Vec.new())).collect();
        let @relevant_patterns = this.patterns.iter().filter(@pat => unwrap_or(@ctor.is_covered_by(@cx, @pat.ctor()), false));
        @relevant_patterns.forEach(@pat => {
            let @specialized = @pat.specialize(@ctor, @arity);
            for (let [@subpat, @column] of @specialized.into_iter().zip(@specialized_columns)) {
                @column.expand_and_push(@subpat);
            }
        });
        return @specialized_columns;
    }`],
];
export const validation:Rules=[
  [`pub(crate) fn @check<'p, Cx: PatCx>(
    @cx: &Cx,
    @arms: &[MatchArm<'p, Cx>],
    ) -> Result<(), Cx::Error> {
    let @pat_column = PatternColumn::new(@arms);
    @recurse(@cx, &@pat_column)
    }`,
`export function @check<Cx extends PatCx<Cx>>(
    @cx: Cx,
    @arms: readonly MatchArm<Cx>[],
): Result<void, Cx["Error"]> {
    let @pat_column = PatternColumn.new(@arms);
    return @recurse(@cx, @pat_column);
}`],
  [`fn @recurse<'p, Cx: PatCx>(
    @cx: &Cx,
    @column: &PatternColumn<'p, Cx>,
    ) -> Result<(), Cx::Error> {
    let Some(@ty) = @column.head_ty() else {
        return Ok(());
    };
    let mut @deref_pat = None;
    let mut @normal_pat = None;
    for @pat in @column.iter() {
        match @pat.ctor() {
            Wildcard | Opaque(_) => {}
            DerefPattern(_) => @deref_pat = Some(@pat),
            _ => @normal_pat = Some(@pat),
        }
    }
    if let Some(@deref_pat) = @deref_pat
        && let Some(@normal_pat) = @normal_pat
    {
        return Err(@cx.report_mixed_deref_pat_ctors(@deref_pat, @normal_pat));
    }
    let @set = @column.analyze_ctors(@cx, &@ty)?;
    for @ctor in @set.present {
        for @specialized_column in @column.specialize(@cx, &@ty, &@ctor).iter() {
            @recurse(@cx, @specialized_column)?;
        }
    }
    Ok(())
    }`,
`function @recurse<Cx extends PatCx<Cx>>(
    @cx: Cx,
    @column: PatternColumn<Cx>,
): Result<void, Cx["Error"]> {
    let @ty = @column.head_ty();
    if (@ty === None) return Ok(undefined);
    let @deref_pat: Pat<Cx> = None;
    let @normal_pat: Pat<Cx> = None;
    for (let @pat of @column.iter()) {
        switch (@pat.ctor().tag) {
            case Wildcard: case Opaque: break;
            case DerefPattern: @deref_pat = Some(@pat); break;
            default: @normal_pat = Some(@pat);
        }
    }
    if (@deref_pat !== None && @normal_pat !== None) {
        return Err(@cx.report_mixed_deref_pat_ctors(@deref_pat, @normal_pat));
    }

    let @set = @column.analyze_ctors(@cx, @ty);
    if (!@set.ok) return @set;
    for (let @ctor of @set.value.present) {
        for (let @specialized_column of @column.specialize(@cx, @ty, @ctor)) {
            let result = @recurse(@cx, @specialized_column);
            if (!result.ok) return result;
        }
    }
    return Ok(undefined);
}`],
];
export const alternatives:Rules=[
  [`pub(crate) fn as_pat(&self) -> Option<&'p DeconstructedPat<Cx>> {
        match self {
            PatOrWild::Wild => None,
            PatOrWild::Pat(@pat) => Some(@pat),
        }
    }`,
`    public as_pat(): Option<DeconstructedPat<Cx>> {
        return match_opt(this,
            PatOrWildId.Wild, () => None,
            PatOrWildId.Pat, @pat => Some(@pat),
        );
    }`],
  [`pub(crate) fn is_or_pat(&self) -> bool {
        match self {
            PatOrWild::Wild => false,
            PatOrWild::Pat(@pat) => @pat.is_or_pat(),
        }
    }`,
`    public is_or_pat(): bool {
        return match(this,
            PatOrWildId.Wild, () => false,
            PatOrWildId.Pat, @pat => @pat.is_or_pat(),
        );
    }`],
  [`pub(crate) fn expand_or_pat(self) -> SmallVec<[Self; 1]> {
        match self {
            PatOrWild::Pat(@pat) if @pat.is_or_pat() => {
                @pat.iter_fields().map(|@ipat| PatOrWild::Pat(&@ipat.pat)).collect()
            }
            _ => smallvec![self],
        }
    }`,
`    public expand_or_pat(): SmallVec<[Self<Cx>,1]> {
        return match_pat(this,PatOrWildId.Pat,@pat=>@pat.is_or_pat(),
            @pat=>@pat.iter_fields().map(@ipat=>PatOrWild.Pat(@ipat.pat)).collect(),
            ()=>smallvec(this));
    }`],
  [`pub(crate) fn flatten_or_pat(self) -> SmallVec<[Self; 1]> {
        match self {
            PatOrWild::Pat(@pat) if @pat.is_or_pat() => @pat
                .iter_fields()
                .flat_map(|@ipat| PatOrWild::Pat(&@ipat.pat).flatten_or_pat())
                .collect(),
            _ => smallvec![self],
        }
    }`,
`    public flatten_or_pat(): SmallVec<[Self<Cx>,1]> {
        return match_pat(this,PatOrWildId.Pat,@pat=>@pat.is_or_pat(),@pat=>@pat.iter_fields()
            .flat_map(@ipat => PatOrWild.Pat(@ipat.pat).flatten_or_pat())
            .collect(),()=>smallvec(this));
    }`],
  [`pub(crate) fn specialize(
        &self,
        @other_ctor: &Constructor<Cx>,
        @ctor_arity: usize,
    ) -> SmallVec<[PatOrWild<'p, Cx>; 2]> {
        match self {
            PatOrWild::Wild => (0..@ctor_arity).map(|_| PatOrWild::Wild).collect(),
            PatOrWild::Pat(@pat) => @pat.specialize(@other_ctor, @ctor_arity),
        }
    }`,
`    public specialize(
        @other_ctor: Constructor<Cx>,
        @ctor_arity: usize,
    ): SmallVec<[PatOrWild<Cx>, 2]> {
        return match(this,
            PatOrWildId.Wild, () => range(0, @ctor_arity).map(_ => PatOrWild.Wild<Cx>()).collect(),
            PatOrWildId.Pat, @pat => @pat.specialize(@other_ctor, @ctor_arity),
        );
    }`],
];

// A partial set is only allowed when projecting methods from a provider.
// Consumers and full implementations must account for every declaration.
export function translateRules(rows:{body:Row;docs:Row;comments:Row}[],rules:Rules,shared:Capture=Object.create(null)){
  const pending=new Set(rules);
  const output=rows.map(row=>{
    const names:Capture=Object.create(null);
    let code:string|undefined;
    for(const rule of pending){
      const capture=shape(row.body,rule[0]);
      if(!capture)continue;
      Object.assign(names,capture);
      code=rule[1];
      pending.delete(rule);break;
    }
    ensure(code,"unsupported pattern operation "+row.body.slice(0,7).join(" "));
    distinct([...Object.values(names),"PatternColumn","PatOrWild","PatOrWildId","Vec","None","Some","Ok","Err",
      "Opaque","DerefPattern","Wildcard","undefined","range","unwrap_or","patterns","result","match","match_opt","match_pat","smallvec"]);
    if(names.recurse){
      ensure(!shared.recurse||shared.recurse===names.recurse,"wrong pattern recursion");
      shared.recurse=names.recurse;
    }
    const indent=code.startsWith("    ")?"    ":"";
    const text=code.replace(/@(\w+)/g,(_,key)=>{
      ensure(names[key],"missing binding "+key);
      return names[key];
    });
    const at=text.indexOf("{\n")+2;
    const docs=row.docs.map(note=>indent+note+"\n").join("");
    return docs+text.slice(0,at)+row.comments.map(note=>indent+"    "+note+"\n").join("")+text.slice(at);
  });
  ensure(!pending.size,"missing pattern operation");
  return output.join("\n\n");
}
