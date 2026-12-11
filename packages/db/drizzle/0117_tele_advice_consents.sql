CREATE TABLE "tele_advice_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"practice_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"owner_state" varchar(2) NOT NULL,
	"consent_version" varchar(32) NOT NULL,
	"consent_text" text NOT NULL,
	"disclaimer_text" text NOT NULL,
	"source" varchar(32) NOT NULL,
	"ip_address" varchar(64),
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tele_advice_consents" ADD CONSTRAINT "tele_advice_consents_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tele_advice_consents" ADD CONSTRAINT "tele_advice_consents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tele_advice_consents" ADD CONSTRAINT "tele_advice_consents_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tele_advice_consents" ADD CONSTRAINT "tele_advice_consents_appointment_tenant_fk" FOREIGN KEY ("practice_id","appointment_id") REFERENCES "public"."appointments"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tele_advice_consents" ADD CONSTRAINT "tele_advice_consents_client_tenant_fk" FOREIGN KEY ("practice_id","client_id") REFERENCES "public"."clients"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tele_advice_consents_appointment_idx" ON "tele_advice_consents" USING btree ("practice_id","appointment_id");--> statement-breakpoint
CREATE INDEX "tele_advice_consents_client_idx" ON "tele_advice_consents" USING btree ("practice_id","client_id","accepted_at");--> statement-breakpoint
ALTER TABLE "tele_advice_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "tele_advice_consents"
	USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR "practice_id" = nullif(current_setting('app.current_practice_id', true), '')::uuid)
	WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR "practice_id" = nullif(current_setting('app.current_practice_id', true), '')::uuid);--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openpims_app') THEN
		REVOKE ALL ON tele_advice_consents FROM openpims_app;
		GRANT SELECT, INSERT ON tele_advice_consents TO openpims_app;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON tele_advice_consents FROM anon; END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON tele_advice_consents FROM authenticated; END IF;
END $$;
