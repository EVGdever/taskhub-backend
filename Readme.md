# Описание
Это учебный сервер: без шифрования паролей, без JWT (простой токен). Для курса ок.  

**Для «прод»-варианта можно быстро прикрутить:**
- bcrypt для паролей,  
- простой JWT (по секрету из JWT_SECRET),  
- блокировку CORS по домену фронтенда,  
- бэкап БД (копия файла при изменении).  

# Сборка и запуск с сохранением БД на хосте
### 1) собрать образ
```shell
docker build -t taskhub-api .
```

### 2) создать локальную папку для данных
```shell
mkdir "data"
```

### 3) запустить, примонтировав volume и указав путь к БД
```shell
docker run --rm -p 5000:5000 ^
  -v "%cd%\data:/data" ^
  -e DATA_FILE=/data/taskhub.json ^
  --name taskhub-api ^
  taskhub-api
```

### Проверка:
Swagger UI: http://localhost:5000/api/docs  
OpenAPI JSON: http://localhost:5000/api/openapi.json  
Health: GET http://localhost:5000/api/health → вернёт путь к БД
