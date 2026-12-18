-- CoS-F-DA1 (Atlas 12-17): governed district-admin assignment, the only source of district-wide authority.
-- Prepared locally. Do not apply to any hosted database without separate database approval.

-- CreateTable
CREATE TABLE "DistrictAdminAssignment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approvalRef" TEXT NOT NULL,
    "grantedById" TEXT,
    "grantedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DistrictAdminAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DistrictAdminAssignment_userId_status_idx" ON "DistrictAdminAssignment"("userId", "status");

-- CreateIndex
CREATE INDEX "DistrictAdminAssignment_districtId_status_idx" ON "DistrictAdminAssignment"("districtId", "status");

-- AddForeignKey
ALTER TABLE "DistrictAdminAssignment" ADD CONSTRAINT "DistrictAdminAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DistrictAdminAssignment" ADD CONSTRAINT "DistrictAdminAssignment_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "District"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Governance guards (not expressible in the Prisma schema; the application also refuses these cases):
-- only the three lifecycle states, and at most one live (ACTIVE, unrevoked) assignment per user.
ALTER TABLE "DistrictAdminAssignment" ADD CONSTRAINT "DistrictAdminAssignment_status_check" CHECK ("status" IN ('PENDING', 'ACTIVE', 'REVOKED'));
ALTER TABLE "DistrictAdminAssignment" ADD CONSTRAINT "DistrictAdminAssignment_revoked_consistency_check" CHECK (("status" = 'REVOKED') = ("revokedAt" IS NOT NULL));
CREATE UNIQUE INDEX "DistrictAdminAssignment_one_live_per_user" ON "DistrictAdminAssignment"("userId") WHERE "status" = 'ACTIVE' AND "revokedAt" IS NULL;

ALTER TABLE "DistrictAdminAssignment" ENABLE ROW LEVEL SECURITY;
