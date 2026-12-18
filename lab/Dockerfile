FROM python:3.12-slim
WORKDIR /work
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/work/scripts
COPY lab/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# The matcher and questionnaire are pure modules. Omit the production app factory and database.
COPY backend/app/matching.py backend/app/validation.py backend/app/
COPY backend/app/preferences/questions.py backend/app/preferences/validation.py backend/app/preferences/
COPY scripts/evaluation_core.py scripts/evaluation_report.py scripts/evaluate_roommates.py scripts/
COPY backend/tests/fixtures/matching_baseline.json backend/tests/fixtures/
RUN mkdir /work/evaluation_runs && chown 65534:65534 /work/evaluation_runs
COPY lab/*.py lab/
COPY lab/static lab/static
COPY lab/templates lab/templates
USER 65534:65534
EXPOSE 8080
CMD ["gunicorn", "--chdir", "lab", "--bind", "0.0.0.0:8080", "--workers", "1", "--threads", "4", "--timeout", "120", "server:app"]
