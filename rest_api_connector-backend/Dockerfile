FROM python:3.11-alpine

ENV APP_NAME="rest_api_connector"
WORKDIR /usr/local/src/${APP_NAME}
COPY src .

EXPOSE 40405
ENTRYPOINT ["python", "-u", "proxy.py"]
