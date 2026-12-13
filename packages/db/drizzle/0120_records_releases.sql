CREATE TABLE "records_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"practice_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"consent_request_id" uuid NOT NULL,
	"sent_by" uuid,
	"recipient_name" varchar(200) NOT NULL,
	"recipient_email" varchar(320) NOT NULL,
	"message" text,
	"file_ids" uuid[] NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"email_status" varchar(16) DEFAULT 'pending' NOT NULL,
	"provider_message_id" varchar(255),
	"first_opened_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"open_count" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "records_releases_token_hash_format_check" CHECK ("records_releases"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "records_releases_email_status_check" CHECK ("records_releases"."email_status" in ('pending', 'sent', 'failed')),
	CONSTRAINT "records_releases_file_ids_check" CHECK (cardinality("records_releases"."file_ids") between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_consent_request_id_consent_requests_id_fk" FOREIGN KEY ("consent_request_id") REFERENCES "public"."consent_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_patient_tenant_fk" FOREIGN KEY ("practice_id","patient_id") REFERENCES "public"."patients"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_consent_tenant_fk" FOREIGN KEY ("practice_id","consent_request_id") REFERENCES "public"."consent_requests"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_sender_tenant_fk" FOREIGN KEY ("practice_id","sent_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "records_releases" ADD CONSTRAINT "records_releases_revoker_tenant_fk" FOREIGN KEY ("practice_id","revoked_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "records_releases_token_hash_uq" ON "records_releases" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "records_releases_patient_idx" ON "records_releases" USING btree ("practice_id","patient_id","created_at");--> statement-breakpoint
ALTER TABLE "records_releases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "records_releases"
	USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR "practice_id" = nullif(current_setting('app.current_practice_id', true), '')::uuid)
	WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR "practice_id" = nullif(current_setting('app.current_practice_id', true), '')::uuid);--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openpims_app') THEN
		REVOKE ALL ON records_releases FROM openpims_app;
		GRANT SELECT, INSERT, UPDATE ON records_releases TO openpims_app;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON records_releases FROM anon; END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON records_releases FROM authenticated; END IF;
END $$;
