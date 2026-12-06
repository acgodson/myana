#!/bin/bash
# Remove everything created for Myana in the AWS account. Run from the repo root.
set -euo pipefail
. deploy/aws.env
export AWS_PROFILE AWS_REGION
aws ec2 terminate-instances --instance-ids "$INSTANCE" >/dev/null
aws ec2 wait instance-terminated --instance-ids "$INSTANCE"
aws ec2 release-address --allocation-id "$ELASTIC_IP"
aws ec2 delete-security-group --group-id "$SECURITY_GROUP"
aws ec2 delete-key-pair --key-name "$KEY_PAIR"
ETAG=$(aws cloudfront get-distribution-config --id "$DISTRIBUTION" --query ETag --output text)
aws cloudfront get-distribution-config --id "$DISTRIBUTION" --query DistributionConfig > /tmp/myana-cf.json
node -e 'const f="/tmp/myana-cf.json",c=JSON.parse(require("fs").readFileSync(f));c.Enabled=false;require("fs").writeFileSync(f,JSON.stringify(c))'
aws cloudfront update-distribution --id "$DISTRIBUTION" --if-match "$ETAG" --distribution-config file:///tmp/myana-cf.json >/dev/null
aws cloudfront wait distribution-deployed --id "$DISTRIBUTION"
aws cloudfront delete-distribution --id "$DISTRIBUTION" --if-match "$(aws cloudfront get-distribution --id "$DISTRIBUTION" --query ETag --output text)"
echo "removed"
