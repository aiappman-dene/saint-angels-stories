# Saint Angels Stories production monitoring

This Terraform module creates Google Cloud Monitoring uptime checks, Cloud Run error/latency/memory alerts, log-based metrics for failed story jobs, quality-gate failures, refunds and readiness failures, plus a monthly billing budget.

It does not create notification channels. Create or select email, SMS, PagerDuty or other channels in Google Cloud Monitoring and pass their resource names through `notification_channels`.

The module also does not apply changes automatically. From this directory, authenticate with Application Default Credentials or a tightly scoped deployment identity, then run:

```bash
terraform init
terraform fmt -check
terraform validate
terraform plan \
  -var='project_id=saint-angels-stories' \
  -var='project_number=YOUR_SAINT_ANGELS_PROJECT_NUMBER' \
  -var='api_host=YOUR_CLOUD_RUN_HOSTNAME' \
  -var='billing_account_id=YOUR_BILLING_ACCOUNT_ID' \
  -var='monthly_budget_gbp=50'
terraform apply \
  -var='project_id=saint-angels-stories' \
  -var='project_number=YOUR_SAINT_ANGELS_PROJECT_NUMBER' \
  -var='api_host=YOUR_CLOUD_RUN_HOSTNAME' \
  -var='billing_account_id=YOUR_BILLING_ACCOUNT_ID' \
  -var='monthly_budget_gbp=50'
```

For notification channels, first run `gcloud beta monitoring channels list --project=saint-angels-stories`, then pass the returned resource names with a `.tfvars` file that is kept outside Git. Do not commit billing account IDs, Terraform state, service-account keys or notification secrets.

The `/ready` uptime check requires the deployed Cloud Run service to have Firebase Admin ADC and Gemini configuration available. It should remain separate from `/health`: `/health` confirms that the process is alive, while `/ready` confirms that production dependencies can be reached.

The alert thresholds are intentionally conservative starting points. After two weeks of real traffic, tune them using p95 latency, first-attempt story success rate, quality-gate failure rate, refund rate and normal daily request volume.
