# Orders example

Start moto, configure the local runner, and run the assembly:

```sh
docker run --rm -p 127.0.0.1:5000:5000 motoserver/moto:latest
printf '%s\n' '{"provision":true,"AWS_ENDPOINT_URL":"http://127.0.0.1:5000"}' > examples/orders/config.json
node src/cli.mjs run examples/orders --config examples/orders/config.json
```

Use the printed API address:

```sh
curl -X POST "$API/orders" -H 'content-type: application/json' -d '{"item":"book"}'
curl "$API/orders/ORDER_ID"
```

The POST returns an ID and a pending status. The queue processor changes the status to done. Resources remain in moto after the runner stops. The example uses dummy signing credentials and no AWS SDK.
