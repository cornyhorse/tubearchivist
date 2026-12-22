"""celery entry points of the work queue"""

from celery import shared_task
from jobs.src.engine import clear_next_pump, execute, pump


@shared_task(name="run_job")
def run_job(job_id: int, claim: float | None = None) -> str | None:
    """run one job claimed by the pump; claim: which start this is for"""
    return execute(job_id, claim)


@shared_task(name="jobs_pump")
def jobs_pump() -> list[int]:
    """
    start queued jobs: the wake-up for delays and rate limits, and every
    minute from beat as a safety net
    """
    clear_next_pump()
    return pump()
