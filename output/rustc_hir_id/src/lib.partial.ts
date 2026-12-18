import { CRATE_DEF_ID, LocalDefId, ItemLocalId, assert_eq, Option, Some, None, bool } from "../../../src/hir-id";

export type OwnerId = {
    def_id: LocalDefId,
}

export type HirId = {
    owner: OwnerId,
    local_id: ItemLocalId,
}

export const HirId = {
    INVALID: {owner: {def_id: CRATE_DEF_ID}, local_id: ItemLocalId.INVALID},
    expect_owner(self: HirId): OwnerId { assert_eq(self.local_id.index(), 0); return self.owner; },
    as_owner(self: HirId): Option<OwnerId> { return self.local_id.index() === 0 ? Some(self.owner) : None; },
    is_owner(self: HirId): bool { return self.local_id.index()===0; },
    make_owner(owner: LocalDefId): HirId { return {owner: {def_id: owner}, local_id: ItemLocalId.ZERO}; },
};

export const CRATE_HIR_ID: HirId = {owner: {def_id: CRATE_DEF_ID}, local_id: ItemLocalId.ZERO};
export const CRATE_OWNER_ID: OwnerId = {def_id: CRATE_DEF_ID};
