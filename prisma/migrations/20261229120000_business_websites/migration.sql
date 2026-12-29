-- ZP-975: a business's own websites (name, logo, WhatsApp number) and what each shows for each product.
-- Only adds two empty tables and one type; no existing table or row changes. Used only where one server runs several
-- businesses. To undo: DROP TABLE "WebsiteOffer", "Website"; DROP TYPE "WebsiteSells".

-- CreateEnum
CREATE TYPE "WebsiteSells" AS ENUM ('FASHION', 'OTHER');

-- CreateTable
CREATE TABLE "Website" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tagline" TEXT NOT NULL DEFAULT '',
    "logoKey" TEXT,
    "whatsappNumber" TEXT,
    "sells" "WebsiteSells" NOT NULL DEFAULT 'FASHION',
    "wholeCatalogue" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "Website_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteOffer" (
    "websiteId" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "priceUsd" DECIMAL(10,2),
    "imageKeys" TEXT[],
    "live" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "WebsiteOffer_pkey" PRIMARY KEY ("websiteId","productId")
);

-- CreateIndex
CREATE INDEX "WebsiteOffer_productId_idx" ON "WebsiteOffer"("productId");

-- AddForeignKey
ALTER TABLE "WebsiteOffer" ADD CONSTRAINT "WebsiteOffer_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "Website"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteOffer" ADD CONSTRAINT "WebsiteOffer_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The rules the app checks, held by the database too (not expressible in schema.prisma).
ALTER TABLE "Website" ADD CONSTRAINT "Website_name_check" CHECK (btrim("name") <> '');
ALTER TABLE "WebsiteOffer" ADD CONSTRAINT "WebsiteOffer_title_check" CHECK (btrim("title") <> '');
ALTER TABLE "WebsiteOffer" ADD CONSTRAINT "WebsiteOffer_priceUsd_check" CHECK ("priceUsd" > 0);
ALTER TABLE "WebsiteOffer" ADD CONSTRAINT "WebsiteOffer_imageKeys_check" CHECK ("imageKeys" IS NOT NULL AND cardinality("imageKeys") > 0);
