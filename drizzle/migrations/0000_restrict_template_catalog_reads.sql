DROP POLICY IF EXISTS journey_templates_read_all ON public.journey_templates;
CREATE POLICY journey_templates_read_team ON public.journey_templates FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'admin')) OR (select public.has_role((select auth.uid()), 'staff')));
DROP POLICY IF EXISTS journey_step_templates_read_all ON public.journey_step_templates;
CREATE POLICY journey_step_templates_read_team ON public.journey_step_templates FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'admin')) OR (select public.has_role((select auth.uid()), 'staff')));
DROP POLICY IF EXISTS automation_templates_read_all ON public.automation_templates;
CREATE POLICY automation_templates_read_team ON public.automation_templates FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'admin')) OR (select public.has_role((select auth.uid()), 'staff')));