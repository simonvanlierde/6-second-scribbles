# spell-checker: ignore aquasec
# Tool images that CI and `just check-security` run. Never built: the FROM lines sit here so
# Dependabot's docker ecosystem bumps them. Callers read an image by its stage name, e.g.
# awk '$NF == "trivy" {print $2}' ci/images.Dockerfile
FROM aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36 AS trivy
# Keep in step with the betterleaks hook rev in .pre-commit-config.yaml.
FROM ghcr.io/betterleaks/betterleaks:v1.10.1@sha256:f345c1ac502abc51ec334c3d815ad18a79fb1509555fc4496b2cb88e760681b3 AS betterleaks
